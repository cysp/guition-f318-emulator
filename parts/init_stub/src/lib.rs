//! Pad-bound replacements for the factory experiment's two --i2c-dev fixtures.
//! DRV2605L sequencer and ES8389 startup registers. No audio or actuator model.

mod drv2605l;

use esp_part::prelude::*;

#[derive(Default)]
struct Stub {
    bus: I2cClaim,
    registers: Vec<u8>,
    haptic: Option<drv2605l::Sequencer>,
    cursor: usize,
    writes: u32,
    reads: u32,
}

impl Device for Stub {
    const NAME: &'static str = "init_stub";
    const ON_BUS: bool = true;

    fn configure(&mut self, config: &PartConfig) {
        self.bus = I2cClaim {
            addr: config.addr,
            scl_pin: config.pins.get("SCL").copied(),
            sda_pin: config.pins.get("SDA").copied(),
        };
        self.registers = vec![0; 256];
        self.haptic = match config.addr {
            0x5a => {
                let mut sequencer = drv2605l::Sequencer::default();
                sequencer.reset(&mut self.registers);
                Some(sequencer)
            }
            0x10 => {
                self.registers[0xfd..=0xfe].copy_from_slice(&[0x83, 0x89]);
                None
            }
            _ => panic!("unknown F318 register fixture"),
        };
    }

    fn claims(&self) -> Vec<Claim> {
        vec![Claim {
            what: Some(claim::What::I2c(self.bus.clone())),
        }]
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

        let (start, data) = match tx.write.split_first() {
            Some((&reg, data)) => (reg as usize, data),
            None => (self.cursor, &[][..]),
        };
        let end = start + data.len();
        if tx.addr != self.bus.addr || end > 256 || tx.read_len > (256 - end) as u32 {
            return Some(reply);
        }

        if let Some(haptic) = &mut self.haptic {
            for (reg, &value) in (start..end).zip(data) {
                haptic.write(&mut self.registers, reg, value);
            }
        } else {
            self.registers[start..end].copy_from_slice(data);
        }
        self.cursor = end + tx.read_len as usize;
        reply.data = self.registers[end..self.cursor].to_vec();
        reply.ack = true;
        self.reads += u32::from(tx.read_len > 0);
        self.writes += u32::from(!data.is_empty());
        Some(reply)
    }

    fn poll(&mut self, now_ns: u64) -> Option<EmulatorMessage> {
        if let Some(haptic) = &mut self.haptic {
            haptic.poll(&mut self.registers, now_ns);
        }
        None
    }

    fn state(&self) -> Option<State> {
        Some(
            State::new()
                .set("reads", self.reads)
                .set("writes", self.writes),
        )
    }
}

esp_part::export_part!(Stub, buffer = 512);

#[cfg(test)]
mod tests {
    use super::*;

    fn device(addr: u32) -> Stub {
        let mut part = Stub::default();
        part.configure(&PartConfig {
            addr,
            ..Default::default()
        });
        part
    }

    impl Stub {
        fn transfer(&mut self, write: &[u8], read_len: u32) -> BusReply {
            let tx = I2cTransaction {
                addr: self.bus.addr,
                write: write.to_vec(),
                read_len,
                ..Default::default()
            };
            self.on_bus(&BusRequest {
                correlation_id: 118,
                op: Some(bus_request::Op::I2c(tx)),
            })
            .unwrap()
        }

        fn write(&mut self, bytes: &[u8]) {
            assert!(self.transfer(bytes, 0).ack);
        }

        fn read(&mut self, reg: u8) -> u8 {
            self.transfer(&[reg], 1).data[0]
        }
    }

    #[test]
    fn factory_register_transactions() {
        for (addr, id_reg, id) in [(0x5a, 0, &[0xe0][..]), (0x10, 0xfd, &[0x83, 0x89][..])] {
            let mut part = device(addr);
            part.write(&[]);
            assert_eq!(part.transfer(&[id_reg], id.len() as u32).data, id);

            // V1.0 selects the register, reads it separately and sets bit 7.
            part.write(&[0x1a]);
            let read = part.transfer(&[], 1);
            assert_eq!(read.correlation_id, 118);
            let feedback = if addr == 0x5a { 0x36 } else { 0 };
            assert_eq!(read.data, [feedback]);
            part.write(&[0x1a, feedback | 0x80]);
            assert_eq!(part.read(0x1a), feedback | 0x80);

            assert!(!part.transfer(&[0xff, 1, 2], 0).ack);
            assert_eq!(part.read(0xff), 0);
            assert!(!part.transfer(&[], 1).ack);
        }
    }

    #[test]
    fn waits_end_at_first_zero_or_eighth_slot() {
        let mut part = device(0x5a);
        part.write(&[1, 0]);
        part.write(&[3, 6, 0x81, 0x82, 0, 0xff]);
        part.write(&[12, 1]);
        part.poll(500_000_000);
        part.poll(529_999_999);
        assert_eq!(part.read(12), 1);
        part.poll(530_000_000);
        assert_eq!(part.read(12), 0);

        // Eight waits and GO in one sequential write.
        part.write(&[4, 0x81, 0x81, 0x81, 0x81, 0x81, 0x81, 0x81, 0x81, 1]);
        part.poll(600_000_000);
        part.poll(679_999_999);
        assert_eq!(part.read(12), 1);
        part.poll(680_000_000);
        assert_eq!(part.read(12), 0);
    }

    #[test]
    fn cancel_then_retrigger_survives_old_deadline_and_clock_rewind() {
        let mut part = device(0x5a);
        part.write(&[1, 0]);
        part.write(&[4, 0x82, 0]);
        part.write(&[12, 1]);
        part.poll(0);
        part.poll(10_000_000);
        assert_eq!(part.read(12), 1);
        part.write(&[12, 0]);
        assert_eq!(part.read(12), 0);
        part.write(&[12, 1]);
        part.poll(10_000_000);
        part.poll(20_000_000);
        assert_eq!(part.read(12), 1);
        part.poll(0);
        part.poll(9_999_999);
        assert_eq!(part.read(12), 1);
        part.poll(10_000_000);
        assert_eq!(part.read(12), 0);
    }

    #[test]
    fn internal_trigger_requires_active_mode_and_nonempty_sequence() {
        let mut part = device(0x5a);
        assert_eq!(part.transfer(&[0], 5).data, [0xe0, 0x40, 0, 1, 1]);
        part.write(&[12, 1]);
        assert_eq!(part.read(12), 0);
        part.write(&[1, 0]);
        part.write(&[3, 6, 0, 1]);
        part.write(&[12, 1]);
        assert_eq!(part.read(12), 0);
        part.write(&[4, 1, 0]);
        part.write(&[12, 1]);
        assert_eq!(part.read(12), 1);
        part.poll(0);
        part.poll(5_000_000);
        assert_eq!(part.read(12), 0);
        part.write(&[12, 1]);
        part.write(&[1, 0x40]);
        assert_eq!(part.read(12), 0);
        assert_eq!(part.read(3), 6);
        part.write(&[1, 0]);
        part.write(&[12, 1]);
        part.write(&[1, 0x80]);
        assert_eq!(part.read(12), 0);
        assert_eq!(part.transfer(&[0], 5).data, [0xe0, 0x40, 0, 1, 1]);
    }
}
