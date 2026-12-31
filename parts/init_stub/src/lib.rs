//! Pad-bound replacements for the factory experiment's two --i2c-dev fixtures.
//! Byte registers only. No GO completion, audio path or actuator behavior.

use esp_part::prelude::*;

#[derive(Default)]
struct Stub {
    bus: I2cClaim,
    registers: Vec<u8>,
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
        match config.addr {
            0x5a => self.registers[0] = 0xe0, // DRV2605L
            0x10 => self.registers[0xfd..=0xfe].copy_from_slice(&[0x83, 0x89]), // ES8389
            _ => panic!("unknown F318 register fixture"),
        }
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

        self.registers[start..end].copy_from_slice(data);
        self.cursor = end + tx.read_len as usize;
        reply.data = self.registers[end..self.cursor].to_vec();
        reply.ack = true;
        self.reads += u32::from(tx.read_len > 0);
        self.writes += u32::from(!data.is_empty());
        Some(reply)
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

    #[test]
    fn factory_register_transactions() {
        for (addr, id_reg, id) in [(0x5a, 0, &[0xe0][..]), (0x10, 0xfd, &[0x83, 0x89][..])] {
            let mut part = Stub::default();
            part.configure(&PartConfig {
                addr,
                ..Default::default()
            });

            let mut transfer = |write: &[u8], read_len| {
                let tx = I2cTransaction {
                    addr,
                    write: write.to_vec(),
                    read_len,
                    ..Default::default()
                };
                part.on_bus(&BusRequest {
                    correlation_id: 118,
                    op: Some(bus_request::Op::I2c(tx)),
                })
                .unwrap()
            };

            assert!(transfer(&[], 0).ack);
            assert_eq!(transfer(&[id_reg], id.len() as u32).data, id);

            // V1.0 selects the haptic register, reads it separately, then writes it.
            assert!(transfer(&[0x1a], 0).ack);
            let read = transfer(&[], 1);
            assert_eq!(read.correlation_id, 118);
            assert_eq!(read.data, [0]);
            assert!(transfer(&[0x1a, 0x80], 0).ack);
            assert_eq!(transfer(&[0x1a], 1).data, [0x80]);

            assert!(!transfer(&[0xff, 1, 2], 0).ack);
            assert_eq!(transfer(&[0xff], 1).data, [0]);
            assert!(!transfer(&[], 1).ack);
        }
    }
}
