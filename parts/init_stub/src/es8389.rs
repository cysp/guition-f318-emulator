//! ES8389 Rev 1.0, stereo I²S subset. Voltages, clocks and filters are not simulated.
use esp_part::prelude::*;
use std::collections::VecDeque;

#[derive(Default)]
pub struct Codec {
    bus: I2sClaim,
    pa: Option<u32>,
    enabled: bool,
    play: Option<audio::Frame>,
    speaker: VecDeque<i16>,
    record: Option<audio::Frame>,
    start_ns: u64,
    sent: u64,
    last_ns: u64,
    tones: [u32; 2],
}

// MSB-aligned serial words. A disabled port or unsupported format is silent.
fn word_mask(regs: &[u8], port: usize) -> i32 {
    // Shared reset, clock and direction-specific reset bits in register 0.
    let reset = if port == 0x20 { 0xf4 } else { 0xea };
    if regs[0xf3] & 0xc1 != 0 || regs[0] & reset != 0 {
        return 0;
    }
    match regs[port] & 0xfc {
        // Normal-polarity I²S, excluding channel mute bits.
        0x60 => !0xffff,
        0x00 => !0xff,
        0x80 => -1,
        _ => 0,
    }
}

fn volume(code: u8) -> f64 {
    // Digital ADC and DAC controls have 0.5 dB steps around 0xbf.
    10f64.powf((f64::from(code) - 191.0) / 40.0)
}

fn sample(value: f64) -> i16 {
    value.round().clamp(-32768.0, 32767.0) as i16
}

impl Codec {
    pub fn new(config: &PartConfig, regs: &mut [u8]) -> Self {
        let pin = |name| config.pins.get(name).copied();
        let codec = Self {
            // Claims name data pads from the MCU end. esp-emu routes on
            // these two pads only, regardless of the clock declarations.
            bus: I2sClaim {
                dout_pin: pin("DSDIN"),
                din_pin: pin("ASDOUT"),
                bclk_pin: pin("SCLK"),
                ws_pin: pin("LRCK"),
            },
            pa: pin("PA"),
            ..Self::default()
        };
        regs[0xf3] = 0xc7;
        Self::reset(regs);
        codec
    }

    fn reset(regs: &mut [u8]) {
        regs[..0xf2].fill(0);
        regs[0] = 0xfe;
        regs[0x25] = 0x06;
        regs[0x27..=0x28].fill(0xbf);
        regs[0x46..=0x47].fill(0xbf);
        regs[0xfd..=0xfe].copy_from_slice(&[0x83, 0x89]);
    }

    pub fn write(regs: &mut [u8], reg: usize, value: u8) {
        if reg < 0xf2 && regs[0xf3] & 1 != 0 {
            return;
        }
        if reg == 0 && value & 0x80 != 0 {
            Self::reset(regs);
        }
        if reg < 0xfd {
            regs[reg] = value;
        }
    }

    pub fn claim(&self) -> Claim {
        Claim {
            what: Some(claim::What::I2s(self.bus.clone())),
        }
    }

    pub fn pins(&mut self, levels: u64) {
        self.enabled = self
            .pa
            .and_then(|pin| levels.checked_shr(pin))
            .is_some_and(|v| v & 1 != 0);
    }

    fn advance(&mut self, now: u64) {
        if now < self.last_ns {
            self.record = None;
            self.play = None;
            self.speaker.clear();
        }
        self.last_ns = now;
    }

    pub fn format(&mut self, fmt: &I2sFormat, now: u64) {
        self.advance(now);
        let frame = audio::Frame::of(fmt).filter(|f| f.slots == 2 && f.width >= 2);
        if fmt.receive {
            self.record = frame;
            self.start_ns = now;
            self.sent = 0;
        } else {
            // Already mixed mono samples depend only on the output rate.
            if self.play.map(|f| f.rate_hz) != frame.map(|f| f.rate_hz) {
                self.speaker.clear();
            }
            self.play = frame;
        }
    }

    pub fn rate(&self, receive: bool) -> u32 {
        (if receive { self.record } else { self.play }).map_or(0, |f| f.rate_hz)
    }

    pub fn playback(&mut self, regs: &[u8], bytes: &[u8], now: u64) {
        self.advance(now);
        let Some(frame) = self.play else { return };
        let gains = [0, 1].map(|ch| {
            if !self.enabled || regs[0x40] & (2 >> ch) != 0 {
                return 0.0;
            }
            let index = if regs[0x43] & 0x40 != 0 { 0 } else { ch };
            volume(regs[0x46 + index])
        });
        // Frame::read left-aligns each container. Limit the serial word
        // before gain, retaining fractional counts until host conversion.
        let mask = word_mask(regs, 0x40);
        // CN3 empty. R55/R56 give the two DAC outputs equal weight.
        for pair in bytes.chunks_exact(frame.bytes()) {
            let [l, r] = [0, 1]
                .map(|ch| sample(f64::from(frame.read(pair, ch) & mask) / 65536.0 * gains[ch]));
            // Each DAC can select the other channel (0x44 bits 5 and 4).
            let left = if regs[0x44] & 0x20 != 0 { r } else { l };
            let right = if regs[0x44] & 0x10 != 0 { l } else { r };
            self.speaker
                .push_back(((i32::from(left) + i32::from(right)) / 2) as i16);
        }
        // Keep at most one second if nobody drains the host's mono output.
        self.speaker
            .drain(..self.speaker.len().saturating_sub(frame.rate_hz as usize));
    }

    pub fn drain(&mut self, out: &mut [u8]) -> usize {
        let n = self.speaker.len().min(out.len() / 2);
        for (pair, value) in out.chunks_exact_mut(2).zip(self.speaker.drain(..n)) {
            pair.copy_from_slice(&value.to_le_bytes());
        }
        n * 2
    }

    pub fn input(&mut self, name: &str) {
        if let Some((key, value)) = set_value(name) {
            let ch = match key {
                "mic1-hz" => 0,
                "mic2-hz" => 1,
                _ => return,
            };
            self.tones[ch] = value.round().clamp(0.0, 20_000.0) as u32;
        }
    }

    pub fn poll(&mut self, regs: &[u8], now: u64) -> Option<EmulatorMessage> {
        self.advance(now);
        let frame = self.record?;
        // The part ABI asks for a 50 ms lead, timed from the RX format.
        let elapsed = now - self.start_ns;
        if frame.frames_in(elapsed) > self.sent {
            self.start_ns = now;
            self.sent = 0;
        }
        let due = frame.frames_in(now - self.start_ns + 50_000_000);
        // Bound PCM by bytes so the encoded message fits the 8 KiB part
        // buffer even with 32-bit samples. The host polls until caught up.
        let count = due
            .saturating_sub(self.sent)
            .min(4096 / frame.bytes() as u64);
        if count == 0 {
            return None;
        }
        let mut pcm = vec![0; count as usize * frame.bytes()];
        let mask = word_mask(regs, 0x20);
        for ch in 0..2 {
            if mask == 0 || regs[0x20] & (2 >> ch) != 0 {
                continue;
            }
            // Both differential inputs select mode 1. Register 0x23 can
            // independently replace either channel with the other.
            let source = if regs[0x23] & (0x20 >> ch) != 0 {
                1 - ch
            } else {
                ch
            };
            if regs[0x72 + source] & 0x70 != 0x10 {
                continue;
            }
            let hz = self.tones[source];
            if hz == 0 || 2 * hz >= frame.rate_hz {
                continue;
            }
            let index = if regs[0x24] & 0x80 != 0 { 0 } else { ch };
            // ADC1_180C and ADC2_180C invert the selected outputs.
            let inverted = regs[0x25] & (0x40 >> ch) != 0;
            let magnitude = 10000.0 * volume(regs[0x27 + index]);
            for (i, pair) in pcm.chunks_exact_mut(frame.bytes()).enumerate() {
                let half = (self.sent + i as u64) * u64::from(2 * hz) / u64::from(frame.rate_hz);
                let negative = (half % 2 != 0) ^ inverted;
                let v = if negative { -magnitude } else { magnitude };
                // The synthetic source has 16 bits of precision. Preserve the
                // sign bit at the MSB and pad wider containers with low zeros.
                frame.write(pair, ch, i32::from(sample(v)) << 16);
            }
        }
        self.sent += count;
        Some(samples(&pcm, now))
    }
}
