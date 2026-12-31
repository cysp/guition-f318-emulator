//! Independent active-low directional contacts. Durations are simulator defaults.

use esp_part::prelude::*;

const LOW_NS: u32 = 75_000_000;
const PERIOD_NS: u64 = 120_000_000;

#[derive(Default)]
struct Dial {
    a: Option<u32>,
    b: Option<u32>,
    pending: Option<u32>,
    last_poll: u64,
    next: u64,
    sent: u64,
    dropped: u64,
}

impl Device for Dial {
    const NAME: &'static str = "sscm110100";

    fn configure(&mut self, config: &PartConfig) {
        self.a = config.pins.get("A").copied();
        self.b = config.pins.get("B").copied();
    }

    fn claims(&self) -> Vec<Claim> {
        [self.a, self.b]
            .into_iter()
            .flatten()
            .filter_map(drives_pin)
            .collect()
    }

    fn on_input(&mut self, name: &str) {
        // The ABI calls poll immediately after each input.
        self.pending = match name {
            "a" => self.a,
            "b" => self.b,
            _ => None,
        };
    }

    fn poll(&mut self, now: u64) -> Option<EmulatorMessage> {
        // On guest reset esp-emu cancels future pulses and ends active ones high.
        if now < self.last_poll {
            self.next = 0;
        }
        self.last_poll = now;

        let pin = self.pending.take()?;
        let start = now.max(self.next);
        if start - now >= 6 * PERIOD_NS {
            self.dropped += 1;
            return None;
        }

        self.next = start + PERIOD_NS;
        self.sent += 1;
        Some(play(pin, false, &[LOW_NS], start))
    }

    fn state(&self) -> Option<State> {
        Some(
            State::new()
                .set("sent", self.sent)
                .set("dropped", self.dropped),
        )
    }
}

esp_part::export_part!(Dial, buffer = 256);

#[cfg(test)]
mod tests {
    use super::*;
    use esp_part::Payload;

    #[test]
    fn independent_pulses_share_spacing_and_reset_the_schedule() {
        let mut dial = Dial::default();
        dial.configure(&PartConfig {
            pins: [("A".into(), 3), ("B".into(), 2)].into(),
            ..Default::default()
        });

        let now = 5_000_000_000;
        for (i, (direction, pin)) in [("b", 2), ("a", 3)].into_iter().cycle().take(6).enumerate() {
            dial.on_input(direction);
            let message = dial.poll(now).unwrap();
            assert_eq!(message.sim_time_ns, now + i as u64 * 120_000_000);
            let Some(Payload::PulseDrive(pulse)) = message.payload else {
                panic!("expected pulse")
            };
            assert_eq!(pulse.pin, pin);
            assert!(!pulse.first_level);
            assert_eq!(pulse.widths_ns, [75_000_000]);
            assert!(dial.poll(now).is_none());
        }

        dial.on_input("b");
        assert!(dial.poll(now).is_none());
        assert_eq!(dial.dropped, 1);

        dial.on_input("a");
        assert_eq!(dial.poll(1).unwrap().sim_time_ns, 1);
        dial.on_input("x");
        assert!(dial.poll(2).is_none());
    }
}
