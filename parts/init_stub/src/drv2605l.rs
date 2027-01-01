//! Internal trigger playback (TI SLOS854D §§8.3.5.2.1, 8.6.2–8.6.6).
const MODE: usize = 0x01;
const LIBRARY: usize = 0x03;
const GO: usize = 0x0c;
const MS: u64 = 1_000_000;

#[derive(Default)]
pub struct Sequencer {
    remaining_ns: u64,
    last_poll: Option<u64>,
}

impl Sequencer {
    pub fn reset(&mut self, regs: &mut [u8]) {
        *self = Self::default();
        // Table 3, unprogrammed device. Only non-zero defaults are shown.
        regs.fill(0);
        regs[0] = 0xe0;
        regs[MODE] = 0x40;
        regs[LIBRARY] = 1;
        regs[4] = 1;
        regs[0x11..=0x20].copy_from_slice(&[
            0x05, 0x19, 0xff, 0x19, 0xff, 0x3e, 0x8c, 0x0c, 0x6c, 0x36, 0x93, 0xf5, 0xa0, 0x20,
            0x80, 0x33,
        ]);
    }

    pub fn write(&mut self, regs: &mut [u8], reg: usize, value: u8) {
        match reg {
            0 => (), // read-only status
            MODE if value & 0x80 != 0 => self.reset(regs),
            MODE => {
                regs[MODE] = value & 0x47;
                if regs[MODE] != 0 {
                    self.stop(regs);
                }
            }
            LIBRARY => regs[LIBRARY] = value & 0x17,
            GO if value & 1 == 0 => self.stop(regs),
            GO if regs[MODE] == 0 && regs[GO] == 0 => {
                self.remaining_ns = regs[4..GO]
                    .iter()
                    .take_while(|&&step| step != 0)
                    .map(|&step| match step {
                        0x80.. => u64::from(step & 0x7f) * 10 * MS,
                        _ if regs[LIBRARY] & 7 == 0 => 0, // empty library
                        // One nominal playback interval per effect. ROM lengths are unknown.
                        _ => 5 * MS,
                    })
                    .sum();
                regs[GO] = u8::from(self.remaining_ns != 0);
            }
            GO => (),
            _ => regs[reg] = value,
        }
    }

    fn stop(&mut self, regs: &mut [u8]) {
        *self = Self::default();
        regs[GO] = 0;
    }

    pub fn poll(&mut self, regs: &mut [u8], now_ns: u64) {
        if self.remaining_ns == 0 {
            return;
        }
        // Bus requests have no clock. The poll immediately after GO anchors
        // playback. A chip clock rewind preserves the remaining duration.
        if let Some(last) = self.last_poll.replace(now_ns) {
            self.remaining_ns = self
                .remaining_ns
                .saturating_sub(now_ns.saturating_sub(last));
            if self.remaining_ns == 0 {
                self.stop(regs);
            }
        }
    }
}
