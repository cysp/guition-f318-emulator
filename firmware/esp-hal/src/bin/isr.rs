#![no_std]
#![no_main]

use core::{
    cell::RefCell,
    sync::atomic::{AtomicU32, Ordering},
};

use critical_section::Mutex;
use esp_hal::{
    delay::Delay,
    gpio::{Event, Input, InputConfig, Io, Pull},
    main,
    uart::Uart,
};
use esp_println::println;

esp_bootloader_esp_idf::esp_app_desc!();

#[panic_handler]
fn panic(info: &core::panic::PanicInfo) -> ! {
    println!("D13 PANIC {}", info);
    loop {
        core::hint::spin_loop()
    }
}

static COUNT: AtomicU32 = AtomicU32::new(0);
static BUTTON: Mutex<RefCell<Option<Input<'static>>>> = Mutex::new(RefCell::new(None));

#[esp_hal::handler]
fn falling() {
    critical_section::with(|cs| {
        if let Some(b) = BUTTON.borrow_ref_mut(cs).as_mut() {
            if b.is_interrupt_set() {
                b.clear_interrupt();
                COUNT.fetch_add(1, Ordering::Relaxed);
            }
        }
    });
}

#[main]
fn main() -> ! {
    let p = esp_hal::init(esp_hal::Config::default());
    let mut uart = Uart::new(p.UART0, Default::default())
        .unwrap()
        .with_rx(p.GPIO59)
        .with_tx(p.GPIO58);

    let mut io = Io::new(p.IO_MUX);
    io.set_interrupt_handler(falling);
    let mut button = Input::new(p.GPIO2, InputConfig::default().with_pull(Pull::Up));
    critical_section::with(|cs| {
        button.listen(Event::FallingEdge);
        BUTTON.borrow_ref_mut(cs).replace(button);
    });

    println!("D13 HAL READY V1");
    let mut last = 0;
    loop {
        let n = COUNT.load(Ordering::Relaxed);
        if n != last {
            last = n;
            println!("D13 ISR {}", n);
        }

        if uart.read_ready() {
            let mut b = [0u8; 1];
            if uart.read(&mut b).unwrap() == 1 {
                println!("D13 RX {:02x}", b[0]);
                if b[0] == b'!' {
                    panic!("requested");
                }
            }
        }

        Delay::new().delay_micros(200);
    }
}
