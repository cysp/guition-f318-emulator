//! F318 write profile. Controller memory is independent of the visible aperture.

use esp_part::prelude::*;

const W: usize = 360;
const H: usize = 390;
const FRAME_NS: u64 = 16_666_667;

enum Reset {
    PowerOn,
    Hardware,
    Software,
}

enum PixelFormat {
    Rgb666,
    Rgb565,
}

impl PixelFormat {
    // Expand to the preview's precision on write so COLMOD changes never
    // reinterpret stored pixels. Both QSPI opcodes carry whole bytes.
    fn decode(&self, bytes: &[u8]) -> Option<[u8; 3]> {
        match (self, bytes) {
            (Self::Rgb565, &[hi, lo]) => {
                let r = hi >> 3;
                let g = (hi & 7) << 3 | lo >> 5;
                let b = lo & 31;
                Some([r << 3 | r >> 2, g << 2 | g >> 4, b << 3 | b >> 2])
            }
            (Self::Rgb666, &[r, g, b]) => Some([r, g, b].map(|v| (v & 0xfc) | v >> 6)),
            _ => None,
        }
    }
}

enum Transfer {
    Header(Vec<u8>),
    Params(u8, Vec<u8>),
    Read(u8), // One response byte pending the eight dummy clocks.
    Pixels {
        format: PixelFormat,
        lines: u32,
        bytes: [u8; 3],
        used: usize,
    },
    Invalid,
}

impl Default for Transfer {
    fn default() -> Self {
        Self::Header(Vec::new())
    }
}

#[derive(Default)]
struct Controller {
    page: u8,
    awake: bool,
    on: bool,
    invert: bool,
    te: bool,
    colmod: u8,
    mad: u8,
    cols: (usize, usize),
    rows: (usize, usize),
    cursor: usize,
}

impl Controller {
    // IFPF selects the MCU interface independently of RGB VIPF.
    fn format(&self) -> Option<PixelFormat> {
        match self.colmod {
            0x05 | 0x55 | 0x65 => Some(PixelFormat::Rgb565),
            0x06 | 0x56 | 0x66 => Some(PixelFormat::Rgb666),
            _ => None,
        }
    }

    fn read(&self, cmd: u8) -> Option<u8> {
        match cmd {
            0x0b => Some(self.mad),
            0x0c => self.format().map(|_| self.colmod),
            0x0d => Some(u8::from(self.invert) << 5),
            _ => None,
        }
    }

    fn set_madctl(&mut self, value: u8) {
        if (value ^ self.mad) & 0x20 != 0 {
            (self.cols, self.rows) = (self.rows, self.cols);
            self.cursor = 0;
        }
        self.mad = value;
    }
}

#[derive(Default)]
struct Panel {
    spi: SpiClaim,
    te: u32,
    bl: u32,
    rst: u32,
    held: bool,
    digital: bool,
    pwm: Option<(u64, u64)>,
    ctrl: Controller,
    transfer: Transfer,
    gram: Vec<[u8; 3]>,
    dirty: Option<(usize, usize)>,
    out: Vec<u8>,
    last: u64,
    next: u64,
    unsupported: u64,
    vendor: u64,
    pad_mismatches: u64,
}

impl Panel {
    fn lit(&self) -> bool {
        self.ctrl.awake && self.ctrl.on && self.pwm.map_or(self.digital, |(high, _)| high > 0)
    }

    fn repaint(&mut self) {
        self.dirty = Some((0, W - 1))
    }

    fn reset(&mut self, cause: Reset) {
        let mut ctrl = Controller {
            colmod: 0x06,
            cols: (0, W - 1),
            rows: (0, H - 1),
            ..Default::default()
        };
        // ST77916 pp. 173–174, 184, 190. RASET ends at 359 after a
        // pin reset. Software reset restores the full window in MADCTL order.
        match cause {
            Reset::PowerOn => {}
            Reset::Hardware => ctrl.rows = ctrl.cols,
            Reset::Software => {
                ctrl.set_madctl(self.ctrl.mad);
                ctrl.colmod = self.ctrl.colmod;
            }
        }
        self.ctrl = ctrl;
        self.transfer = Transfer::default();
        self.next = 0;
        self.repaint()
    }

    fn window(data: &[u8], limit: usize) -> Option<(usize, usize)> {
        let &[a, b, c, d] = data else { return None };
        let lo = u16::from_be_bytes([a, b]) as usize;
        let hi = u16::from_be_bytes([c, d]) as usize;
        (lo <= hi && hi < limit).then_some((lo, hi))
    }

    fn pixel(&mut self, value: [u8; 3]) -> Option<()> {
        let c = &mut self.ctrl;
        let width = c.cols.1 - c.cols.0 + 1;
        let mut x = c.cols.0 + c.cursor % width;
        let mut y = c.rows.0 + c.cursor / width;
        if y > c.rows.1 {
            return None;
        }

        c.cursor += 1;
        if c.mad & 32 != 0 {
            std::mem::swap(&mut x, &mut y)
        }
        if c.mad & 64 != 0 {
            x = W - 1 - x
        }
        if c.mad & 128 != 0 {
            y = H - 1 - y
        }

        *self.gram.get_mut(y * W + x)? = value;
        if y < W {
            let (first, last) = self.dirty.unwrap_or((y, y));
            self.dirty = Some((first.min(y), last.max(y)));
        }
        Some(())
    }

    // A header may be split across single-line chunks or supplied as SPI phases.
    fn transfer(&mut self, s: &SpiTransfer) -> Option<Transfer> {
        use Transfer::*;
        let mut phase = std::mem::take(&mut self.transfer);
        // Three-wire mode shares D for replies. A one-line write still uses D.
        if self.held || s.lsb_first || (s.three_wire && s.rx_len != 0) {
            return None;
        }

        let mut data = s.tx.as_slice();
        if let Header(header) = &mut phase {
            match (&s.cmd, &s.addr) {
                (Some(c), Some(a))
                    if header.is_empty()
                        && (c.bits, c.lines, c.data.len()) == (8, 1, 1)
                        && (a.bits, a.lines, a.data.len()) == (24, 1, 3) =>
                {
                    header.extend(&c.data);
                    header.extend(&a.data);
                }
                (None, None) if s.tx_lines == 1 && s.dummy_cycles == 0 => {
                    let n = (4 - header.len()).min(data.len());
                    header.extend(&data[..n]);
                    data = &data[n..];
                    if header.len() < 4 {
                        return Some(phase);
                    }
                }
                _ => return None,
            }
            let c = &mut self.ctrl;
            phase = match header[..] {
                [0x0b, 0, cmd, 0] if c.page == 0 && data.is_empty() => Read(c.read(cmd)?),
                _ if s.dummy_cycles != 0 => return None,
                [op @ (2 | 0x32), 0, cmd @ (0x2c | 0x3c), 0] if c.page == 0 => {
                    let format = c.format()?;
                    let lines = if op == 2 { 1 } else { 4 };
                    if cmd == 0x2c {
                        if !data.is_empty() && s.tx_lines != lines {
                            return None;
                        }
                        c.cursor = 0;
                    }
                    Pixels {
                        format,
                        lines,
                        bytes: [0; 3],
                        used: 0,
                    }
                }
                [2, 0, cmd, 0] => Params(cmd, Vec::new()),
                _ => return None,
            };
        } else if s.cmd.is_some() || s.addr.is_some() {
            return None;
        }

        match &mut phase {
            Read(_) => {
                let header_only =
                    s.cs_keep_active && s.rx_len == 0 && s.dummy_cycles == 0 && data.is_empty();
                let receive = !s.cs_keep_active
                    && s.rx_len == 1
                    && s.rx_lines == 1
                    && s.dummy_cycles == 8
                    && s.tx.is_empty();
                if !header_only && !receive {
                    return None;
                }
            }
            _ if s.dummy_cycles != 0 => return None,
            Pixels {
                format,
                lines,
                bytes,
                used,
            } if data.is_empty() || s.tx_lines == *lines => {
                for &byte in data {
                    bytes[*used] = byte;
                    *used += 1;
                    if let Some(rgb) = format.decode(&bytes[..*used]) {
                        self.pixel(rgb)?;
                        *used = 0;
                    }
                }
            }
            Params(_, params)
                if (data.is_empty() || s.tx_lines == 1) && params.len() + data.len() <= 64 =>
            {
                params.extend(data)
            }
            _ => return None,
        }
        Some(phase)
    }

    fn command(&mut self, cmd: u8, args: &[u8]) {
        let c = &mut self.ctrl;
        match (cmd, args) {
            (0xf0, [page]) => c.page = *page,
            _ if c.page != 0 => self.vendor += 1,
            (1, [] | [0]) => self.reset(Reset::Software),
            (0x10 | 0x11, [] | [0]) => {
                c.awake = cmd == 0x11;
                self.repaint()
            }
            (0x28 | 0x29, [] | [0]) => {
                c.on = cmd == 0x29;
                self.repaint()
            }
            (0x20 | 0x21, [] | [0]) => {
                c.invert = cmd == 0x21;
                self.repaint()
            }
            (0x34 | 0x35, [] | [0]) => c.te = cmd == 0x35,
            (0x36, [m]) if m & !0xe8 == 0 => {
                c.set_madctl(*m);
                self.repaint()
            }
            (0x3a, [format]) => {
                c.colmod = *format;
                if c.format().is_none() {
                    self.unsupported += 1;
                }
            }
            (0x2a | 0x2b, _) => {
                let col = cmd == 0x2a;
                let limit = if col == (c.mad & 32 == 0) { W } else { H };
                let Some(range) = Self::window(args, limit) else {
                    self.unsupported += 1;
                    return;
                };
                let axis = if col { &mut c.cols } else { &mut c.rows };
                *axis = range;
                c.cursor = 0;
            }
            _ => self.unsupported += 1,
        }
    }
}

impl Device for Panel {
    const NAME: &'static str = "st77916";
    const ON_BUS: bool = true;
    const ON_MESSAGE: bool = true;

    fn configure(&mut self, c: &PartConfig) {
        let pin = |name: &str| {
            let n = c.pins[name];
            assert!(n < 64);
            n
        };

        self.spi = SpiClaim {
            cs_pin: Some(pin("CS")),
            clk_pin: Some(pin("SCK")),
            mosi_pin: Some(pin("D0")),
            miso_pin: Some(pin("D1")),
            wp_pin: Some(pin("D2")),
            hd_pin: Some(pin("D3")),
            ..Default::default()
        };
        self.bl = pin("BL");
        self.te = pin("TE");
        self.rst = pin("RST");
        self.gram.resize(W * H, [0; 3]);
        self.reset(Reset::PowerOn);
    }

    fn claims(&self) -> Vec<Claim> {
        vec![
            Claim {
                what: Some(claim::What::Spi(self.spi.clone())),
            },
            drives_pin(self.te).unwrap(),
            watches((1 << self.rst) | (1 << self.bl)),
            reads_pwm(1 << self.bl),
        ]
    }

    fn on_bus(&mut self, r: &BusRequest) -> Option<BusReply> {
        let Some(bus_request::Op::Spi(s)) = &r.op else {
            return None;
        };

        // esp-emu routes by CS. Its reported line pins can disagree with
        // the guest's SPI setup, so expose the discrepancy without remapping.
        if !s.tx.is_empty() {
            let pins = [
                self.spi.mosi_pin,
                self.spi.miso_pin,
                self.spi.wp_pin,
                self.spi.hd_pin,
            ];
            if pins
                .iter()
                .take(s.tx_lines as usize)
                .enumerate()
                .any(|(i, pin)| pin.is_some() && *pin != s.line_pins.get(i).copied())
            {
                self.pad_mismatches += 1;
            }
        }

        let phase = self.transfer(s).unwrap_or(Transfer::Invalid);
        let mut value = None;
        if s.cs_keep_active {
            self.transfer = phase;
        } else {
            match phase {
                Transfer::Read(byte) => value = Some(byte),
                Transfer::Params(cmd, args) => self.command(cmd, &args),
                Transfer::Pixels { used: 0, .. } => (),
                _ => self.unsupported += 1,
            }
        }

        (s.rx_len != 0).then_some(BusReply {
            correlation_id: r.correlation_id,
            op: BusOp::Spi as i32,
            ack: value.is_some(),
            data: value.into_iter().collect(),
        })
    }

    fn on_pins(&mut self, levels: u64, _now: u64) {
        let lit = self.lit();
        let held = levels & (1 << self.rst) == 0;
        if held && !self.held {
            self.reset(Reset::Hardware)
        }
        self.held = held;
        self.digital = levels & (1 << self.bl) != 0;
        if lit != self.lit() {
            self.repaint()
        }
    }

    fn on_pwm(&mut self, p: &PwmState) {
        if p.pin == self.bl {
            let lit = self.lit();
            self.pwm = (p.period_ns > 0).then_some((p.high_ns, p.period_ns));
            if lit != self.lit() {
                self.repaint()
            }
        }
    }

    fn poll(&mut self, now: u64) -> Option<EmulatorMessage> {
        if now < self.last {
            self.next = 0;
            self.transfer = Transfer::default()
        }
        self.last = now;
        if !self.ctrl.te || !self.ctrl.awake || now < self.next {
            return None;
        }
        self.next = if now - self.next >= FRAME_NS {
            now + FRAME_NS
        } else {
            self.next + FRAME_NS
        };
        Some(play(self.te, true, &[1_000_000], now))
    }

    fn state(&self) -> Option<State> {
        let (high, period) = self.pwm.unwrap_or_default();
        Some(
            State::new()
                .set("on", self.lit())
                .set("te", self.ctrl.te)
                .set("invert", self.ctrl.invert)
                .set("high_ns", high)
                .set("period_ns", period)
                .set("unsupported", self.unsupported)
                .set("vendor", self.vendor)
                .set("pad_mismatches", self.pad_mismatches)
                .set("width", W)
                .set("height", W)
                .set("format", "rgba-rows"),
        )
    }

    fn render(&mut self) -> Option<&[u8]> {
        let (first, last) = self.dirty.take()?;
        self.out.clear();
        for n in [first, last - first + 1, W, W] {
            self.out.extend((n as u16).to_le_bytes())
        }

        let lit = self.lit();
        for &pixel in &self.gram[first * W..(last + 1) * W] {
            // F318 preview assumes the vendor's INVON setting displays source colours.
            let mut rgb = if !lit {
                [0; 3]
            } else if self.ctrl.invert {
                pixel
            } else {
                pixel.map(|v| !v)
            };
            if self.ctrl.mad & 8 != 0 {
                rgb.swap(0, 2);
            }
            self.out.extend(rgb);
            self.out.push(255);
        }
        Some(&self.out)
    }
}

esp_part::export_part!(Panel, buffer = 524288);

#[cfg(test)]
mod tests;
