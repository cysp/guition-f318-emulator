//! Single-contact subset used by GUITION's esp_lcd_touch_cst816s driver.

use esp_part::prelude::*;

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
    next: u64,
    last: u64,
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

        match tx.write.as_slice() {
            [] => (),
            [reg] => self.reg = *reg,
            _ => {
                self.unsupported += 1;
                return Some(reply);
            }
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
        if self.held {
            return None;
        }
        let rewind = now < self.last;
        self.last = now;
        if !rewind && now < self.next {
            return None;
        }
        self.next = (now / 10_000_000 + 1) * 10_000_000;

        if self.reported == self.position {
            return None;
        }
        self.reported = self.position;
        Some(play(self.int?, false, &[1_000_000], now))
    }

    fn on_pins(&mut self, levels: u64, _now: u64) {
        self.held = self.reset.is_some_and(|pin| levels & (1 << pin) == 0);
        if self.held {
            self.reported = None;
            self.sample = [0; 15];
            self.reg = 0;
            self.next = 0;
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

    fn read(t: &mut Touch, reg: Option<u8>, read_len: u32) -> BusReply {
        t.on_bus(&BusRequest {
            correlation_id: 4,
            op: Some(bus_request::Op::I2c(I2cTransaction {
                addr: 0x15,
                write: reg.into_iter().collect(),
                read_len,
                continues: reg.is_none(),
                ..Default::default()
            })),
        })
        .unwrap()
    }

    #[test]
    fn one_irq_per_changed_sample_and_coherent_split_reads() {
        let mut t = Touch {
            int: Some(8),
            ..Default::default()
        };

        t.on_input("down:261,151");
        let Some(esp_part::Payload::PulseDrive(p)) = t.poll(0).unwrap().payload else {
            panic!()
        };
        assert_eq!(p.pin, 8);
        assert!(!p.first_level);
        assert_eq!(p.widths_ns, [1_000_000]);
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
