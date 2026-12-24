use rqrr::PreparedImage;
use wasm_bindgen::prelude::*;

const MAX_SIDE: u32 = 2048;

#[wasm_bindgen(js_name = decodeQr)]
pub fn decode_qr(luma: &[u8], width: u32, height: u32) -> Option<String> {
    if !(1..=MAX_SIDE).contains(&width) || !(1..=MAX_SIDE).contains(&height) {
        return None;
    }
    let (width, height) = (width as usize, height as usize);
    if luma.len() != width * height {
        return None;
    }
    let mut image =
        PreparedImage::prepare_from_greyscale(width, height, |x, y| luma[y * width + x]);
    image.detect_grids().iter().find_map(|grid| grid.decode().ok()).map(|(_, text)| text)
}

#[cfg(test)]
mod tests {
    use std::f64::consts::TAU;

    use ot_core::crypto::{InviteCode, PairingCode, PairingSecret};
    use ot_core::{InviteUri, PairUri};

    use super::*;

    const RELAY: &str = "wss://relais.exemple.net:7878";
    const DARK_ROOM: f64 = 30.0;
    const BRIGHT_ROOM: f64 = 215.0;

    fn pair_link() -> String {
        let code = PairingCode {
            token: *b"0123456789",
            secret: PairingSecret::from_bytes(*b"valeur inventee!"),
        };
        PairUri { server_url: RELAY.into(), code: code.encode().to_string() }.encode()
    }

    fn invite_link() -> String {
        let code = InviteCode {
            token: *b"9876543210",
            secret: PairingSecret::from_bytes(*b"autre invention!"),
            anchor: *b"empreinte fictiv",
        };
        let app = InviteUri { server_url: RELAY.into(), code: code.encode().to_string() }.encode();
        let query = app.split_once('?').expect("lien avec paramètres").1;
        format!("https://invitation.exemple.net/i/#{query}&h=Alice&g=Camille")
    }

    struct Scene {
        width: usize,
        height: usize,
        side: f64,
        turn: f64,
        lean: f64,
        blur: f64,
        noise: f64,
        room: f64,
        paper: f64,
        ink: f64,
    }

    impl Default for Scene {
        fn default() -> Self {
            Self {
                width: 640,
                height: 480,
                side: 260.0,
                turn: 0.0,
                lean: 0.0,
                blur: 0.0,
                noise: 0.0,
                room: DARK_ROOM,
                paper: 235.0,
                ink: 25.0,
            }
        }
    }

    struct Random(u64);

    impl Random {
        fn next(&mut self) -> f64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            (self.0 >> 11) as f64 / (1u64 << 53) as f64
        }
    }

    impl Scene {
        fn shoot(&self, text: &str) -> Vec<u8> {
            let code = qrcode::QrCode::new(text.as_bytes()).unwrap();
            let modules = code.width() as f64;
            let dark = code.to_colors();
            let quiet = 4.0;
            let (sin, cos) = (self.turn.to_radians().sin(), self.turn.to_radians().cos());
            let lean = self.lean.to_radians();
            let distance = 3.0;
            let light = |px: f64, py: f64| {
                let u = (px - self.width as f64 / 2.0) / self.side;
                let v = (py - self.height as f64 / 2.0) / self.side;
                let (u, v) = (u * cos + v * sin, v * cos - u * sin);
                let depth = distance * lean.cos() - u * lean.sin();
                if depth <= 0.0 {
                    return self.room;
                }
                let along = u * distance / depth;
                let across = v * (distance + along * lean.sin()) / distance;
                let x = (along + 0.5) * modules;
                let y = (across + 0.5) * modules;
                let inside = |t: f64| (-quiet..modules + quiet).contains(&t);
                if !inside(x) || !inside(y) {
                    return self.room;
                }
                let on_code = (0.0..modules).contains(&x) && (0.0..modules).contains(&y);
                let module = || dark[y as usize * code.width() + x as usize];
                if on_code && module() == qrcode::Color::Dark { self.ink } else { self.paper }
            };
            let mut random = Random(0x9E37_79B9_7F4A_7C15);
            let mut shot = Vec::with_capacity(self.width * self.height);
            for y in 0..self.height {
                for x in 0..self.width {
                    let mut sum = 0.0;
                    for sy in 0..2 {
                        for sx in 0..2 {
                            sum += light(
                                x as f64 + (f64::from(sx) + 0.5) / 2.0,
                                y as f64 + (f64::from(sy) + 0.5) / 2.0,
                            );
                        }
                    }
                    shot.push(sum / 4.0);
                }
            }
            blurred(shot, self.width, self.height, self.blur)
                .into_iter()
                .map(|value| {
                    let gauss =
                        (-2.0 * (1.0 - random.next()).ln()).sqrt() * (TAU * random.next()).cos();
                    (value + gauss * self.noise).clamp(0.0, 255.0) as u8
                })
                .collect()
        }

        fn seen_within_a_second(&self, text: &str) -> bool {
            (0..10).any(|frame| {
                let shaken = f64::from(frame) - 4.5;
                let scene =
                    Self { turn: self.turn + shaken * 0.7, side: self.side + shaken, ..*self };
                let shot = reduced(&scene.shoot(text), scene.width);
                let (width, height) = (scene.width.min(640), scene.height.min(480));
                decode_qr(&shot, width as u32, height as u32).as_deref() == Some(text)
            })
        }
    }

    fn reduced(shot: &[u8], width: usize) -> Vec<u8> {
        if width == 640 {
            return shot.to_vec();
        }
        let at = |x: usize, y: usize| u32::from(shot[y * width + x]);
        (0..640 * 480)
            .map(|i| (i % 640 * 2, i / 640 * 2))
            .map(|(x, y)| at(x, y) + at(x + 1, y) + at(x, y + 1) + at(x + 1, y + 1))
            .map(|sum| (sum / 4) as u8)
            .collect()
    }

    fn blurred(shot: Vec<f64>, width: usize, height: usize, sigma: f64) -> Vec<f64> {
        if sigma == 0.0 {
            return shot;
        }
        let reach = (sigma * 3.0).ceil() as isize;
        let weights: Vec<f64> =
            (-reach..=reach).map(|d| (-((d * d) as f64) / (2.0 * sigma * sigma)).exp()).collect();
        let total: f64 = weights.iter().sum();
        let pass = |from: &[f64], dx: isize, dy: isize| -> Vec<f64> {
            let at = |x: isize, y: isize| {
                let x = x.clamp(0, width as isize - 1) as usize;
                let y = y.clamp(0, height as isize - 1) as usize;
                from[y * width + x]
            };
            (0..width * height)
                .map(|i| {
                    let (x, y) = ((i % width) as isize, (i / width) as isize);
                    let sum: f64 = (-reach..=reach)
                        .zip(&weights)
                        .map(|(d, w)| w * at(x + d * dx, y + d * dy))
                        .sum();
                    sum / total
                })
                .collect()
        };
        pass(&pass(&shot, 1, 0), 0, 1)
    }

    fn assert_seen(scene: &Scene) {
        for room in [DARK_ROOM, BRIGHT_ROOM] {
            let scene = Scene { room, ..*scene };
            assert!(scene.seen_within_a_second(&pair_link()), "appairage, fond {room}");
            assert!(scene.seen_within_a_second(&invite_link()), "invitation, fond {room}");
        }
    }

    #[test]
    fn reads_a_code_facing_the_camera() {
        assert_seen(&Scene::default());
    }

    #[test]
    fn reads_a_turned_code() {
        assert_seen(&Scene { turn: 25.0, noise: 6.0, ..Scene::default() });
        assert_seen(&Scene { turn: 90.0, noise: 6.0, ..Scene::default() });
    }

    #[test]
    fn reads_a_leaning_code() {
        assert_seen(&Scene { lean: 30.0, blur: 0.7, noise: 6.0, ..Scene::default() });
    }

    #[test]
    fn reads_a_blurred_code() {
        assert_seen(&Scene { blur: 1.0, noise: 6.0, side: 300.0, ..Scene::default() });
    }

    #[test]
    fn reads_a_large_shot_reduced_to_640_pixels() {
        assert_seen(&Scene {
            width: 1280,
            height: 960,
            side: 560.0,
            lean: 10.0,
            blur: 1.5,
            noise: 6.0,
            ..Scene::default()
        });
    }

    #[test]
    fn an_image_without_code_gives_nothing() {
        assert_eq!(decode_qr(&[200; 640 * 480], 640, 480), None);
        let mut random = Random(7);
        let noise: Vec<u8> = (0..640 * 480).map(|_| (random.next() * 255.0) as u8).collect();
        assert_eq!(decode_qr(&noise, 640, 480), None);
    }

    #[test]
    fn a_size_that_does_not_match_is_refused() {
        assert_eq!(decode_qr(&[], 0, 0), None);
        assert_eq!(decode_qr(&[0; 10], 4, 4), None);
        assert_eq!(decode_qr(&[0; 16], u32::MAX, u32::MAX), None);
    }
}
