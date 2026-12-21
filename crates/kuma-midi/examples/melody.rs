//! Prints the guide-melody channel picked for NCN songs:
//! `cargo run -p kuma-midi --example melody -- <NCN root> <folder>/<id> ...`
use std::{env, fs, path::Path};

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let root = Path::new(&args[0]);
    for song in &args[1..] {
        let (folder, id) = song.split_once('/').expect("folder/id");
        let mid = fs::read(root.join("SONG").join(folder).join(format!("{id}.mid"))).expect("mid");
        let lyr = fs::read(root.join("LYRICS").join(folder).join(format!("{id}.lyr"))).expect("lyr");
        let cur = fs::read(root.join("CURSOR").join(folder).join(format!("{id}.cur"))).expect("cur");
        match kuma_midi::load_ncn(&mid, &lyr, &cur) {
            Ok(ncn) => {
                let melody = kuma_midi::channel_summary(&ncn.song).into_iter().find(|info| info.is_likely_melody);
                println!("{song}: melody channel {:?}", melody.map(|info| (info.channel, info.program)));
            }
            Err(error) => println!("{song}: {error}"),
        }
    }
}
