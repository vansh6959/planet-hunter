// The app is the web page in ../page inside its own window. All the planet finding is there.
// This file only fetches things from NASA, because a page is not allowed to do that itself.

// No extra black console window in the finished app.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{fs, time::Duration};
use tauri::{ipc::Response, AppHandle, Manager};
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};

const CATALOGUE: &str = "https://mast.stsci.edu/api/v0/invoke";
const RECORDINGS: &str = "https://mast.stsci.edu/api/v0.1/Download/file?uri=mast:TESS/product/";
const PLANET_LIST: &str = "https://exoplanetarchive.ipac.caltech.edu/TAP/sync";
const BIGGEST_FILE: u64 = 40_000_000; // bytes. A normal recording is about 2 million

fn internet() -> ureq::Agent {
    let windows_security = TlsConfig::builder()
        .provider(TlsProvider::NativeTls)
        .root_certs(RootCerts::PlatformVerifier)
        .build();
    ureq::Agent::config_builder()
        .tls_config(windows_security)
        .timeout_global(Some(Duration::from_secs(60)))
        .build()
        .into()
}

fn explain(error: ureq::Error) -> String {
    format!("NASA's archive did not answer properly ({error})")
}

/// Ask NASA's star catalogue. The page writes the question.
#[tauri::command(async)]
fn ask_catalogue(question: String) -> Result<String, String> {
    internet()
        .post(CATALOGUE)
        .send_form([("request", question.as_str())])
        .and_then(|mut answer| answer.body_mut().read_to_string())
        .map_err(explain)
}

/// Is a planet already listed for this star? "candidates" picks the list of unconfirmed ones.
#[tauri::command(async)]
fn listed_planets(tic: u64, candidates: bool) -> Result<String, String> {
    let query = if candidates {
        format!("select toi,pl_orbper,pl_rade,tfopwg_disp from toi where tid={tic}")
    } else {
        format!("select pl_name,pl_orbper,pl_radj from pscomppars where tic_id='TIC {tic}'")
    };
    internet()
        .get(PLANET_LIST)
        .query("query", &query)
        .query("format", "json")
        .call()
        .and_then(|mut answer| answer.body_mut().read_to_string())
        .map_err(explain)
}

/// Only names like tess2018234235059-s0002-0000000231279823-0121-s_lc.fits
fn is_recording(name: &str) -> bool {
    name.starts_with("tess")
        && name.ends_with("-s_lc.fits")
        && name.len() < 80
        && name.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
}

/// Download one recording, or read it from the disk if we already have it.
#[tauri::command(async)]
fn get_recording(app: AppHandle, name: String) -> Result<Response, String> {
    if !is_recording(&name) {
        return Err("That is not a TESS recording".into());
    }
    let folder = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("recordings");
    let path = folder.join(&name);
    if let Ok(saved) = fs::read(&path) {
        return Ok(Response::new(saved));
    }
    let bytes = internet()
        .get(format!("{RECORDINGS}{name}"))
        .call()
        .and_then(|mut answer| answer.body_mut().with_config().limit(BIGGEST_FILE).read_to_vec())
        .map_err(explain)?;
    // These files always start with SIMPLE and come in blocks of 2880 bytes.
    if !bytes.starts_with(b"SIMPLE") || bytes.len() % 2880 != 0 {
        return Err("The recording arrived damaged. Try again".into());
    }
    // Not being able to keep a copy is no reason to fail.
    let _ = fs::create_dir_all(&folder).and_then(|_| fs::write(&path, &bytes));
    Ok(Response::new(bytes))
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![ask_catalogue, listed_planets, get_recording])
        .run(tauri::generate_context!())
        .expect("Planet Hunter could not start");
}

#[cfg(test)]
mod tests {
    use super::is_recording;

    #[test]
    fn only_recordings_are_allowed() {
        assert!(is_recording("tess2018234235059-s0002-0000000231279823-0121-s_lc.fits"));
        assert!(!is_recording("tess/../../secret-s_lc.fits"));
        assert!(!is_recording("tess..\\x-s_lc.fits"));
        assert!(!is_recording("tess2018-s0002-1-0121-s_lc.fits&uri=other"));
        assert!(!is_recording("notes.txt"));
    }
}
