#![no_std]
#![no_main]

// Emulation only. Pin assignments are independent of the board file.
use esp_hal::{
    Blocking,
    delay::Delay,
    gpio::{Level, Output, OutputConfig},
    i2c::master::{Error, I2c},
    main,
    peripherals::{GPIO, IO_MUX},
    spi::master::{Address, Command, DataMode, Spi},
    uart::Uart,
};
use esp_println::{print, println};

esp_bootloader_esp_idf::esp_app_desc!();

#[panic_handler]
fn panic(info: &core::panic::PanicInfo) -> ! {
    println!("D13 PANIC {}", info);
    loop {
        core::hint::spin_loop()
    }
}

fn report_pins() {
    print!("SPI pins");
    for pin in 11..=17 {
        let mux = IO_MUX::regs().gpio(pin).read().mcu_sel().bits();
        let out = GPIO::regs().func_out_sel_cfg(pin).read().out_sel().bits();
        print!(" {pin}:{mux}/{out}");
    }
    println!();
}

// Select the panel around each complete command, including its data.
struct Panel<'d> {
    spi: Spi<'d, Blocking>,
    cs: Output<'d>,
}

impl Panel<'_> {
    fn write(&mut self, reg: u8, data: &[u8]) {
        let (opcode, mode) = if reg == 0x2c {
            (0x32, DataMode::Quad)
        } else {
            (0x02, DataMode::Single)
        };
        self.cs.set_low();
        let result = self.spi.half_duplex_write(
            mode,
            Command::_8Bit(opcode, DataMode::Single),
            Address::_24Bit(u32::from(reg) << 8, DataMode::Single),
            0,
            data,
        );
        self.cs.set_high();
        result.unwrap();
    }

    fn wake(&mut self, delay: &Delay) {
        self.write(0x11, &[0]);
        delay.delay_millis(125);
        self.write(0x3a, &[0x55]);
        self.write(0x21, &[0]);
        self.write(0x29, &[0]);
    }

    fn row(&mut self, x: u16, y: u16, data: &[u8]) {
        let [xh, xl] = x.to_be_bytes();
        let [end_h, end_l] = (x + data.len() as u16 / 2 - 1).to_be_bytes();
        let [yh, yl] = y.to_be_bytes();
        self.write(0x2a, &[xh, xl, end_h, end_l]);
        self.write(0x2b, &[yh, yl, yh, yl]);
        self.write(0x2c, data);
    }
}

const PROBE_PAIR: [u8; 4] = [0xf8, 0, 0, 31];

fn probe_resets<'d>(
    panel: &mut Panel<'_>,
    bus: &mut I2c<'_, Blocking>,
    touch: &mut Output<'d>,
    lcd: &mut Output<'d>,
    delay: &Delay,
) {
    bus.write(0x5au8, &[3, 6]).unwrap();
    for (pin, reset, pair) in [(9, touch, PROBE_PAIR), (18, lcd, [255; 4])] {
        reset.set_low();
        delay.delay_millis(20);
        let mut id = [0];
        let chip = match bus.write_read(0x15u8, &[0xa7], &mut id) {
            Ok(()) => i16::from(id[0]),
            Err(Error::AcknowledgeCheckFailed(_)) => -1,
            Err(err) => panic!("{err}"),
        };
        // Four bytes would overwrite the guard even in the RGB666 reset format.
        panel.row(179, 180, &pair);
        let mut library = [0];
        bus.write_read(0x5au8, &[3], &mut library).unwrap();
        println!("D13 RESET {pin} {chip} {}", library[0]);
        delay.delay_millis(50);
        reset.set_high();
        delay.delay_millis(120);
    }
    panel.wake(delay);
}

#[main]
fn main() -> ! {
    let p = esp_hal::init(esp_hal::Config::default());
    let mut uart = Uart::new(p.UART0, Default::default())
        .unwrap()
        .with_rx(p.GPIO59)
        .with_tx(p.GPIO58);
    let delay = Delay::new();
    let mut lcd_reset = Output::new(p.GPIO18, Level::Low, OutputConfig::default());
    let mut touch_reset = Output::new(p.GPIO9, Level::Low, OutputConfig::default());
    delay.delay_millis(20);
    lcd_reset.set_high();
    touch_reset.set_high();
    delay.delay_millis(120);
    let _light = Output::new(p.GPIO7, Level::High, OutputConfig::default());

    let cs = Output::new(p.GPIO13, Level::High, OutputConfig::default());
    let spi = Spi::new(p.SPI2, Default::default())
        .unwrap()
        .with_sck(p.GPIO12)
        .with_sio0(p.GPIO14)
        .with_sio1(p.GPIO15)
        .with_sio2(p.GPIO16)
        .with_sio3(p.GPIO17);
    let mut panel = Panel { spi, cs };
    report_pins();
    panel.wake(&delay);
    let mut pair = [0xf8, 0, 0x07, 0xe0];
    panel.row(179, 180, &pair);
    println!("D13 PANEL");

    let mut bus = I2c::new(p.I2C0, Default::default())
        .unwrap()
        .with_sda(p.GPIO10)
        .with_scl(p.GPIO11);
    report_pins();
    let mut id = [0];
    bus.write_read(0x15u8, &[0xa7], &mut id).unwrap();
    println!("D13 ID {}", id[0]);

    let mut previous = None;
    loop {
        let mut data = [0; 5];
        bus.write_read(0x15u8, &[2], &mut data).unwrap();
        let [count, xh, xl, yh, yl] = data;
        let x = u16::from_be_bytes([xh & 0x0f, xl]);
        let y = u16::from_be_bytes([yh & 0x0f, yl]);
        let current = (count != 0).then_some((x, y));
        if previous != current {
            if let Some((px, py)) = previous {
                let color = match (px, py) {
                    (179, 180) => &pair[..2],
                    (180, 180) => &pair[2..],
                    _ => &[0, 0],
                };
                panel.row(px, py, color);
            }
            if current.is_some() {
                panel.row(x, y, &[255, 255]);
            }
            println!("D13 TOUCH {count} {x} {y}");
            previous = current;
        }

        if uart.read_ready() {
            let mut b = [0u8; 1];
            if uart.read(&mut b).unwrap() == 1 {
                if b[0] == b'I' {
                    probe_resets(
                        &mut panel,
                        &mut bus,
                        &mut touch_reset,
                        &mut lcd_reset,
                        &delay,
                    );
                    pair = PROBE_PAIR;
                    // Repaint a held touch without synthesising another press.
                    if let Some((x, y)) = previous {
                        panel.row(x, y, &[255, 255]);
                    }
                }
                println!("D13 RX {:02x}", b[0]);
            }
        }
        delay.delay_millis(5);
    }
}
