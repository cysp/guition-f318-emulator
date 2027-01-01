//! Single-contact subset used by GUITION's esp_lcd_touch_cst816s driver.

use esp_part::prelude::*;

const EN_CHANGE: u8 = 0x20;
const EN_TOUCH: u8 = 0x40;

struct Config {
    width: u8,
    period: u8,
    irq: u8,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            width: 10,
            period: 1,
            irq: EN_CHANGE,
        }
    }
}

#[derive(Default)]
struct Touch {
    bus: I2cClaim,
    int: Option<u32>,
    reset: Option<u32>,
    held: bool,
    reg: u8,
    sample: [u8; 15],
    position: Option<(u16, u16)>,
    reported: Option<(u16, u16)>,
    config: Config,
    last: u64,
    scanned: bool,
    low_until: u64,
    reads: u32,
    unsupported: u32,
}

impl Device for Touch {
    const NAME: &'static str = "cst816";
    const ON_BUS: bool = true;

    fn configure(&mut self, config: &PartConfig) {
        self.reset = config.pins.get("RST").copied();
        self.bus = I2cClaim {
            addr: 0x15,
            scl_pin: config.pins.get("SCL").copied(),
            sda_pin: config.pins.get("SDA").copied(),
        };
        self.int = config.pins.get("INT").copied();
    }

    fn claims(&self) -> Vec<Claim> {
        let mut claims = vec![Claim {
            what: Some(claim::What::I2c(self.bus.clone())),
        }];
        claims.extend(self.reset.and_then(watches_pin));
        claims.extend(self.int.and_then(drives_pin));
        claims
    }

    fn on_bus(&mut self, request: &BusRequest) -> Option<BusReply> {
        let Some(bus_request::Op::I2c(tx)) = &request.op else {
            return None;
        };
        let mut reply = BusReply {
            correlation_id: request.correlation_id,
            op: BusOp::I2c as i32,
            ..Default::default()
        };
        if self.held || tx.addr != 0x15 {
            return Some(reply);
        }

        if let Some((&reg, values)) = tx.write.split_first() {
            match (reg, values) {
                (_, []) => (),
                (0xed, [width @ 1..=200]) => self.config.width = *width,
                (0xee, [period @ 1..=30]) => self.config.period = *period,
                (0xed, [width @ 1..=200, period @ 1..=30]) => {
                    self.config.width = *width;
                    self.config.period = *period;
                }
                (0xfa, [irq]) if irq & !(EN_CHANGE | EN_TOUCH) == 0 => self.config.irq = *irq,
                _ => {
                    self.unsupported += 1;
                    return Some(reply);
                }
            }
            self.reg = reg + values.len() as u8;
        }

        // A single I²C read can span multiple bus requests, including its last byte.
        if tx.read_len != 0 && !tx.continues {
            let (x, y) = self.reported.unwrap_or_default();
            self.sample[2] = self.reported.is_some() as u8;
            self.sample[3..5].copy_from_slice(&x.to_be_bytes());
            self.sample[5..7].copy_from_slice(&y.to_be_bytes());
        }

        if tx.read_len > 0 {
            let start = self.reg as usize;
            let data = match self.reg {
                0xa7 => &[0xb5][..],
                0xed => &[self.config.width, self.config.period],
                0xee => &[self.config.period],
                0xfa => &[self.config.irq],
                _ => self.sample.get(start..).unwrap_or_default(),
            };
            let Some(bytes) = data.get(..tx.read_len as usize) else {
                // The cursor stops at the first unsupported register.
                self.reg += data.len() as u8;
                self.unsupported += 1;
                return Some(reply);
            };
            reply.data = bytes.to_vec();
            self.reg += tx.read_len as u8;
            self.reads += 1;
        }

        reply.ack = true;
        Some(reply)
    }

    fn on_input(&mut self, input: &str) {
        if input == "up" {
            self.position = None;
            return;
        }

        let parse = |point: &str| {
            let (x, y) = point.split_once(',')?;
            Some((x.parse::<u16>().ok()?, y.parse::<u16>().ok()?))
        };
        let coords = match input.split_once(':') {
            Some(("down", xy)) => xy,
            Some(("move", xy)) if self.position.is_some() => xy,
            _ => return,
        };
        if let Some(point @ (0..=359, 0..=359)) = parse(coords) {
            self.position = Some(point);
        }
    }

    fn poll(&mut self, now: u64) -> Option<EmulatorMessage> {
        let last = std::mem::replace(&mut self.last, now);
        if now < last {
            self.low_until = 0;
            self.scanned = false;
        }
        // Use the current period for both timestamps so changing it doesn't
        // generate a scan by itself or leave an old deadline in force.
        let period = u64::from(self.config.period) * 10_000_000;
        if self.held || (self.scanned && now / period == last / period) {
            return None;
        }
        self.scanned = true;

        let changed = self.reported != self.position;
        self.reported = self.position;
        let irq = self.config.irq;
        let pulse =
            (irq & EN_CHANGE != 0 && changed) || (irq & EN_TOUCH != 0 && self.reported.is_some());
        // PulseDrive serialises waveforms. Don't queue edges while INT is low.
        if !pulse || now < self.low_until {
            return None;
        }
        let width = u32::from(self.config.width) * 100_000;
        self.low_until = now + u64::from(width);
        Some(play(self.int?, false, &[width], now))
    }

    fn on_pins(&mut self, levels: u64, _now: u64) {
        self.held = self.reset.is_some_and(|pin| levels & (1 << pin) == 0);
        if self.held {
            self.reported = None;
            self.sample = [0; 15];
            self.reg = 0;
            self.config = Config::default();
            // RST resets sampling, but esp-emu still owns the GPIO8 waveform.
            self.scanned = false;
        }
    }

    fn state(&self) -> Option<State> {
        Some(
            State::new()
                .set("reads", self.reads)
                .set("unsupported", self.unsupported)
                .set("down", self.reported.is_some())
                .set("reset", self.held),
        )
    }
}

esp_part::export_part!(Touch, buffer = 512);

#[cfg(test)]
mod tests {
    use super::*;

    fn transaction(t: &mut Touch, write: Vec<u8>, read_len: u32, continues: bool) -> BusReply {
        t.on_bus(&BusRequest {
            correlation_id: 4,
            op: Some(bus_request::Op::I2c(I2cTransaction {
                addr: 0x15,
                write,
                read_len,
                continues,
                ..Default::default()
            })),
        })
        .unwrap()
    }

    fn read(t: &mut Touch, reg: Option<u8>, len: u32) -> BusReply {
        transaction(t, reg.into_iter().collect(), len, reg.is_none())
    }

    fn write(t: &mut Touch, bytes: &[u8]) -> bool {
        transaction(t, bytes.to_vec(), 0, false).ack
    }

    fn pulse_width(t: &mut Touch, now: u64) -> u32 {
        let Some(esp_part::Payload::PulseDrive(p)) = t.poll(now).unwrap().payload else {
            panic!()
        };
        assert_eq!(p.pin, 8);
        assert!(!p.first_level);
        let [width] = p.widths_ns.as_slice() else {
            panic!()
        };
        *width
    }

    #[test]
    fn peripheral_reset_cannot_cancel_a_pulse_but_rewind_can() {
        let mut t = Touch {
            int: Some(8),
            reset: Some(9),
            ..Default::default()
        };
        assert!(write(&mut t, &[0xed, 200]));
        t.on_input("down:1,2");
        assert_eq!(pulse_width(&mut t, 10_000_000), 20_000_000);
        t.on_pins(0, 11_000_000);
        t.on_pins(512, 13_000_000);
        assert!(t.poll(13_000_000).is_none());
        assert_eq!(read(&mut t, Some(2), 5).data, [1, 0, 1, 0, 2]);
        t.on_input("up");
        assert!(t.poll(20_000_000).is_none());
        t.on_input("down:3,4");
        assert_eq!(pulse_width(&mut t, 30_000_000), 1_000_000);

        t.on_pins(0, 30_100_000);
        assert!(t.poll(0).is_none());
        t.on_pins(512, 30_200_000);
        assert_eq!(pulse_width(&mut t, 30_200_000), 1_000_000);
    }

    #[test]
    fn configuration_ranges_cursor_and_reset() {
        let mut t = Touch {
            reset: Some(9),
            ..Default::default()
        };
        assert_eq!(read(&mut t, Some(0xed), 2).data, [10, 1]);
        assert_eq!(read(&mut t, Some(0xfa), 1).data, [0x20]);
        assert!(write(&mut t, &[0xed, 200, 30]));
        assert!(write(&mut t, &[0xfa, 0x60]));
        for invalid in [
            &[0xed, 0][..],
            &[0xed, 201],
            &[0xee, 0],
            &[0xee, 31],
            &[0xed, 1, 31],
            &[0xfa, 0x30],
            &[0xfa, 0x80],
        ] {
            assert!(!write(&mut t, invalid));
        }
        assert_eq!(read(&mut t, Some(0xed), 1).data, [200]);
        assert_eq!(read(&mut t, None, 1).data, [30]);
        assert_eq!(read(&mut t, Some(0xfa), 1).data, [0x60]);
        t.on_pins(0, 0);
        assert!(!write(&mut t, &[0xee, 2]));
        t.on_pins(512, 0);
        assert_eq!(read(&mut t, Some(0xed), 2).data, [10, 1]);
        assert_eq!(read(&mut t, Some(0xfa), 1).data, [0x20]);
    }

    #[test]
    fn masked_scans_track_the_current_period_without_replaying_changes() {
        let mut t = Touch {
            int: Some(8),
            ..Default::default()
        };
        assert!(t.poll(5_000_000).is_none());
        assert!(write(&mut t, &[0xee, 3]));
        t.on_input("down:261,151");
        assert!(t.poll(10_000_000).is_none());
        t.on_input("up");
        assert!(t.poll(30_000_000).is_none());

        assert!(write(&mut t, &[0xfa, 0]));
        t.on_input("down:152,267");
        assert!(t.poll(59_999_999).is_none());
        assert_eq!(read(&mut t, Some(2), 1).data, [0]);
        assert!(t.poll(60_000_000).is_none());
        assert_eq!(read(&mut t, Some(2), 5).data, [1, 0, 152, 1, 11]);
        assert!(write(&mut t, &[0xfa, 0x20]));
        assert!(t.poll(90_000_000).is_none());
        assert!(write(&mut t, &[0xee, 1]));
        t.on_input("up");
        assert!(t.poll(100_000_000).is_some());
    }

    #[test]
    fn periodic_touch_and_change_share_one_interrupt_line() {
        let mut t = Touch {
            int: Some(8),
            ..Default::default()
        };
        assert!(write(&mut t, &[0xed, 1]));
        assert!(write(&mut t, &[0xfa, 0x40]));
        assert!(t.poll(0).is_none());
        t.on_input("down:1,2");
        assert_eq!(pulse_width(&mut t, 10_000_000), 100_000);
        assert_eq!(pulse_width(&mut t, 20_000_000), 100_000);
        t.on_input("up");
        assert!(t.poll(30_000_000).is_none());
        assert_eq!(read(&mut t, Some(2), 1).data, [0]);

        assert!(write(&mut t, &[0xfa, 0x60]));
        assert!(write(&mut t, &[0xed, 200]));
        t.on_input("down:1,2");
        assert_eq!(pulse_width(&mut t, 40_000_000), 20_000_000);
        t.on_input("move:3,4");
        assert!(t.poll(50_000_000).is_none());
        assert_eq!(read(&mut t, Some(2), 5).data, [1, 0, 3, 0, 4]);
        assert_eq!(pulse_width(&mut t, 60_000_000), 20_000_000);
        assert!(write(&mut t, &[0xed, 1]));
        assert!(t.poll(70_000_000).is_none());
        t.on_input("up");
        assert_eq!(pulse_width(&mut t, 0), 100_000);
    }

    #[test]
    fn one_irq_per_changed_sample_and_coherent_split_reads() {
        let mut t = Touch {
            int: Some(8),
            ..Default::default()
        };

        t.on_input("down:261,151");
        assert_eq!(pulse_width(&mut t, 0), 1_000_000);
        assert!(t.poll(10_000_000).is_none());
        assert_eq!(read(&mut t, Some(2), 4).data, [1, 1, 5, 0]);

        t.on_input("move:152,267");
        assert!(t.poll(19_999_999).is_none());
        assert!(t.poll(20_000_000).is_some());
        assert_eq!(read(&mut t, None, 1).data, [151]);
        assert_eq!(read(&mut t, Some(2), 5).data, [1, 0, 152, 1, 11]);

        t.on_input("up");
        assert!(t.poll(30_000_000).is_some());
        assert_eq!(read(&mut t, Some(0), 15).data, [0; 15]);
        assert!(t.poll(40_000_000).is_none());
    }

    #[test]
    fn reset_and_short_taps() {
        let mut t = Touch {
            int: Some(8),
            reset: Some(9),
            ..Default::default()
        };

        t.on_pins(0, 0);
        assert!(!read(&mut t, Some(0xa7), 1).ack);
        t.on_pins(512, 0);
        assert_eq!(read(&mut t, Some(0xa7), 1).data, [181]);
        assert!(!read(&mut t, Some(0xaa), 1).ack);

        t.on_input("down:123,123");

        t.on_input("up");
        t.on_input("down:360,123");
        assert!(t.poll(50_000_000).is_none());

        t.on_input("down:359,359");
        assert!(t.poll(0).is_some());
    }
}
