//! Pad-bound replacements for the factory experiment's two --i2c-dev fixtures.
//! Shared I²C transport for the DRV2605L sequencer and ES8389 codec.

mod drv2605l;
mod es8389;

use esp_part::prelude::*;

enum Peripheral {
    Haptic(drv2605l::Sequencer),
    Codec(es8389::Codec),
}

impl Default for Peripheral {
    fn default() -> Self {
        Self::Haptic(Default::default())
    }
}

#[derive(Default)]
struct Stub {
    bus: I2cClaim,
    registers: Vec<u8>,
    peripheral: Peripheral,
    cursor: usize,
    writes: u32,
    reads: u32,
}

impl Device for Stub {
    const NAME: &'static str = "init_stub";
    const ON_BUS: bool = true;
    const ON_MESSAGE: bool = true;

    fn configure(&mut self, config: &PartConfig) {
        self.bus = I2cClaim {
            addr: config.addr,
            scl_pin: config.pins.get("SCL").copied(),
            sda_pin: config.pins.get("SDA").copied(),
        };
        self.registers = vec![0; 256];
        self.peripheral = match config.addr {
            0x5a => {
                let mut sequencer = drv2605l::Sequencer::default();
                sequencer.reset(&mut self.registers);
                Peripheral::Haptic(sequencer)
            }
            0x10 => Peripheral::Codec(es8389::Codec::new(config, &mut self.registers)),
            _ => panic!("unknown F318 register fixture"),
        };
    }

    fn claims(&self) -> Vec<Claim> {
        let mut claims = vec![Claim {
            what: Some(claim::What::I2c(self.bus.clone())),
        }];
        if let Peripheral::Codec(codec) = &self.peripheral {
            claims.push(codec.claim());
        }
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

        let (start, data) = match tx.write.split_first() {
            Some((&reg, data)) => (reg as usize, data),
            None => (self.cursor, &[][..]),
        };
        let end = start + data.len();
        if tx.addr != self.bus.addr || end > 256 || tx.read_len > (256 - end) as u32 {
            return Some(reply);
        }

        for (reg, &value) in (start..end).zip(data) {
            match &mut self.peripheral {
                Peripheral::Haptic(haptic) => haptic.write(&mut self.registers, reg, value),
                Peripheral::Codec(_) => es8389::Codec::write(&mut self.registers, reg, value),
            }
        }
        self.cursor = end + tx.read_len as usize;
        reply.data = self.registers[end..self.cursor].to_vec();
        reply.ack = true;
        self.reads += u32::from(tx.read_len > 0);
        self.writes += u32::from(!data.is_empty());
        Some(reply)
    }

    fn poll(&mut self, now_ns: u64) -> Option<EmulatorMessage> {
        match &mut self.peripheral {
            Peripheral::Haptic(haptic) => {
                haptic.poll(&mut self.registers, now_ns);
                None
            }
            Peripheral::Codec(codec) => codec.poll(&self.registers, now_ns),
        }
    }

    fn on_pins(&mut self, levels: u64, _: u64) {
        if let Peripheral::Codec(codec) = &mut self.peripheral {
            codec.pins(levels);
        }
    }

    fn on_i2s_format(&mut self, fmt: &I2sFormat, at: u64) {
        if let Peripheral::Codec(codec) = &mut self.peripheral {
            codec.format(fmt, at);
        }
    }

    fn on_i2s_out(&mut self, pcm: &[u8], at: u64) {
        if let Peripheral::Codec(codec) = &mut self.peripheral {
            codec.playback(&self.registers, pcm, at);
        }
    }

    fn on_input(&mut self, name: &str) {
        if let Peripheral::Codec(codec) = &mut self.peripheral {
            codec.input(name);
        }
    }

    fn audio_rate(&self, receive: bool) -> u32 {
        match &self.peripheral {
            Peripheral::Codec(codec) => codec.rate(receive),
            _ => 0,
        }
    }

    fn audio_out(&mut self, out: &mut [u8]) -> usize {
        match &mut self.peripheral {
            Peripheral::Codec(codec) => codec.drain(out),
            _ => 0,
        }
    }

    fn state(&self) -> Option<State> {
        Some(
            State::new()
                .set("reads", self.reads)
                .set("writes", self.writes),
        )
    }
}

esp_part::export_part!(Stub, buffer = 8192, sounds);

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

            if addr == 0x10 {
                // V1.0 releases codec isolation before accessing DVDD registers.
                part.write(&[0xf3, 0]);
            }

            // Exercise the split read and read-modify-write used on the haptic bus.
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
    fn codec_isolation_and_reset_restore_digital_controls() {
        let mut part = device(0x10);
        part.write(&[0x46, 0x97]);
        assert_eq!(part.read(0x46), 0xbf);
        part.write(&[0xf3, 0]);
        part.write(&[0x46, 0x97]);
        assert_eq!(part.read(0x46), 0x97);
        part.write(&[0x25, 0x6a]);
        part.write(&[0, 0x80]);
        assert_eq!(part.read(0x25), 0x06);
        assert_eq!(part.read(0x46), 0xbf);
        part.write(&[0xfd, 0, 0]);
        assert_eq!(part.transfer(&[0xfd], 2).data, [0x83, 0x89]);
    }

    #[test]
    fn adc_polarity_changes_independently_without_restarting_the_tones() {
        let mut part = device(0x10);
        part.write(&[0xf3, 0]);
        part.write(&[0, 1]);
        part.write(&[0x72, 0x10, 0x10]);
        part.write(&[0x20, 0x60]);
        part.on_input("set:mic1-hz=1000");
        part.on_input("set:mic2-hz=1000");
        part.on_i2s_format(
            &I2sFormat {
                receive: true,
                channels: 2,
                bits: 16,
                sample_rate_hz: 16000,
            },
            0,
        );
        // Drain 50 whole cycles. Each subsequent poll adds one half-cycle.
        part.poll(0).unwrap();
        for (now, control, left, right) in [
            (500_000, 0x4a, -10000i16, 10000i16),
            (1_000_000, 0x6a, 10000, 10000),
            (1_500_000, 0x2a, 10000, -10000),
            (2_000_000, 0x0a, -10000, -10000),
        ] {
            part.write(&[0x25, control]);
            let Some(esp_part::Payload::I2sIn(input)) = part.poll(now).unwrap().payload else {
                panic!("expected microphone PCM");
            };
            let pair = [left.to_le_bytes(), right.to_le_bytes()].concat();
            assert_eq!(input.pcm, pair.repeat(8), "0x25 = {control:#04x}");
        }
    }

    #[test]
    fn wide_capture_fits_the_part_buffer_and_delivers_the_full_lead() {
        use esp_part::prost::Message;

        let mut part = esp_part::Part::<Stub, PART_BUFFER>::default();
        part.device = device(0x10);
        part.device.write(&[0xf3, 0]);
        part.device.write(&[0, 1]);
        part.device.write(&[0x72, 0x10]);
        part.device.write(&[0x20, 0x80]);
        part.device.on_input("set:mic1-hz=1000");
        for width in [2usize, 3, 4] {
            let fmt = I2sFormat {
                receive: true,
                channels: 2,
                bits: (width * 8) as u32,
                sample_rate_hz: 48000,
            };
            part.device.on_i2s_format(&fmt, 10);

            // The host accepts at most 256 messages per heartbeat.
            let mut frames = 0;
            for _ in 0..256 {
                let len = part.poll(10);
                if len == 0 {
                    break;
                }
                let msg = EmulatorMessage::decode(&part.buffer[..len as usize]).unwrap();
                let Some(esp_part::Payload::I2sIn(input)) = msg.payload else {
                    panic!("expected microphone PCM");
                };
                assert!(!input.pcm.is_empty());
                assert!(input.pcm.len() <= 4096);
                assert_eq!(input.pcm.len() % (2 * width), 0);
                for pair in input.pcm.chunks_exact(2 * width) {
                    // At 48 kHz the 1 kHz square wave changes sign every 24 frames.
                    let left: i32 = if frames % 48 < 24 { 10000 } else { -10000 };
                    assert_eq!(pair[..width], (left << 16).to_le_bytes()[4 - width..]);
                    assert_eq!(pair[width..], [0; 4][..width]);
                    frames += 1;
                }
            }
            assert_eq!(frames, 2400); // 50 ms at 48 kHz
            assert_eq!(part.poll(10), 0);
        }
    }

    #[test]
    fn speaker_retains_pending_samples_across_width_but_not_rate_changes() {
        let mut part = Stub::default();
        part.configure(&PartConfig {
            addr: 0x10,
            pins: [("PA".into(), 49)].into_iter().collect(),
            ..Default::default()
        });
        part.on_pins(1 << 49, 0);
        part.write(&[0xf3, 0]);
        part.write(&[0, 1]);
        part.write(&[0x40, 0x80]);
        let mut fmt = I2sFormat {
            receive: false,
            channels: 2,
            bits: 16,
            sample_rate_hz: 48000,
        };
        part.on_i2s_format(&fmt, 1);
        part.on_i2s_out(&[6, 0, 0, 0], 2);
        fmt.bits = 24;
        part.on_i2s_format(&fmt, 3);
        // Two -1.5 samples and an incomplete next frame.
        part.on_i2s_out(&[0x80, 0xfe, 0xff, 0x80, 0xfe, 0xff, 0], 4);
        fmt.bits = 32;
        part.on_i2s_format(&fmt, 5);
        part.on_i2s_out(&[0, 0, 0, 0, 0, 0, 8, 0], 6);
        let mut out = [0; 6];
        assert_eq!(part.audio_out(&mut out), 6);
        assert_eq!(out, [3, 0, 0xfe, 0xff, 4, 0]);

        // Just above -1.5 becomes exactly -1.5 at 24 serial bits.
        let pair = [1, 0x80, 0xfe, 0xff].repeat(2);
        part.on_i2s_out(&pair, 7);
        part.write(&[0x40, 0]);
        part.on_i2s_out(&pair, 8);
        assert_eq!(part.audio_out(&mut out), 4);
        assert_eq!(out[..4], [0xff, 0xff, 0xfe, 0xff]);

        part.on_i2s_out(&[0; 4096], 9);
        fmt.sample_rate_hz = 16000;
        part.on_i2s_format(&fmt, 10);
        assert_eq!(part.audio_out(&mut out), 0);
    }

    #[test]
    fn codec_clock_rewind_discards_pcm_until_new_formats() {
        let mut part = device(0x10);
        let mut fmt = I2sFormat {
            receive: true,
            channels: 2,
            bits: 16,
            sample_rate_hz: 16000,
        };
        part.on_i2s_format(&fmt, 10);
        fmt.receive = false;
        part.on_i2s_format(&fmt, 10);
        part.on_i2s_out(&[0; 8], 20);
        let mut output = [0; 2];
        assert_eq!(part.audio_out(&mut output), 2);
        let Some(esp_part::Payload::I2sIn(first)) = part.poll(20).unwrap().payload else {
            panic!("expected microphone PCM");
        };
        assert_eq!(first.pcm, vec![0; 800 * 4]);
        assert!(part.poll(20).is_none());
        assert!(part.poll(0).is_none());
        assert_eq!(part.audio_out(&mut output), 0);
        assert_eq!(part.audio_rate(false), 0);
        assert_eq!(part.audio_rate(true), 0);
        fmt.receive = true;
        part.on_i2s_format(&fmt, 30);
        assert!(part.poll(30).is_some());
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
