#![no_std]
#![no_main]

use esp_hal::{
    delay::Delay,
    gpio::{Input, InputConfig, Pull},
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

#[main]
fn main() -> ! {
    let p = esp_hal::init(esp_hal::Config::default());
    let mut uart = Uart::new(p.UART0, Default::default())
        .unwrap()
        .with_rx(p.GPIO59)
        .with_tx(p.GPIO58);
    let button = Input::new(p.GPIO2, InputConfig::default().with_pull(Pull::Up));

    println!("D13 HAL READY V1");
    let mut low = false;
    loop {
        let now = button.is_low();
        if now != low {
            println!("D13 LOW {}", now);
            low = now;
        }

        if uart.read_ready() {
            let mut b = [0u8; 1];
            if uart.read(&mut b).unwrap() == 1 {
                println!("D13 RX {:02x}", b[0]);
            }
        }

        Delay::new().delay_micros(200);
    }
}
