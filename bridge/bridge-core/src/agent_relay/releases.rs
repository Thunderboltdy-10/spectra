//! The newest Codex and Claude Code there is, from their makers, and from npm
//! when a maker's page doesn't answer.

use std::time::Duration;

use semver::Version;
use serde_json::Value;

use super::copies::{Places, package, test_folder};
use crate::code::model::Agent;

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Release {
    pub version: Version,
    /// When it came out, in milliseconds. None: nobody says.
    pub out: Option<i64>,
    /// The official download for this computer, with its checksum. Codex only.
    pub package: Option<Package>,
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Package {
    pub url: String,
    pub sha256: String,
}

const CODEX: &str = "https://releases.openai.com/codex";
const CODEX_ELSEWHERE: &str = "https://github.com/openai/codex/releases/download";
const CLAUDE: &str = "https://downloads.claude.ai/claude-code-releases";
const NPM: &str = "https://registry.npmjs.org";
/// A list of releases is small. Anything longer isn't one.
const LONGEST: usize = 8 * 1024 * 1024;

/// In a test folder, releases can come from a server made for the test.
fn from(official: &str, kind: &str) -> String {
    match std::env::var("SPECTRA_TEST_RELEASES") {
        Ok(test) if test_folder().is_some() && !test.is_empty() => format!("{}/{kind}", test.trim_end_matches('/')),
        _ => official.to_string(),
    }
}

pub(super) fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder().connect_timeout(Duration::from_secs(20)).read_timeout(Duration::from_secs(60)).build().map_err(|error| error.to_string())
}

struct Page {
    text: String,
    changed: Option<i64>,
}

async fn page(client: &reqwest::Client, url: &str) -> Result<Page, String> {
    let mut response = client.get(url).timeout(Duration::from_secs(30)).send().await.and_then(reqwest::Response::error_for_status).map_err(plain)?;
    let changed = response.headers().get("last-modified").and_then(|value| value.to_str().ok()).and_then(http_date);
    let mut bytes = Vec::new();
    while let Some(part) = response.chunk().await.map_err(plain)? {
        bytes.extend_from_slice(&part);
        if bytes.len() > LONGEST {
            return Err("the answer was too long".into());
        }
    }
    Ok(Page { text: String::from_utf8_lossy(&bytes).into_owned(), changed })
}

/// Why a request failed, without the address in it.
pub(super) fn plain(error: reqwest::Error) -> String {
    match error.status() {
        Some(status) => format!("the server answered {}", status.as_u16()),
        None if error.is_timeout() => "it took too long to answer".into(),
        None if error.is_connect() => "the server can't be reached".into(),
        None => "the connection was lost".into(),
    }
}

/// "Wed, 23 Dec 2026 01:51:04 GMT", in milliseconds.
fn http_date(text: &str) -> Option<i64> {
    let parts: Vec<&str> = text.split_whitespace().collect();
    let [_, day, month, year, time, "GMT"] = parts[..] else { return None };
    let month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].iter().position(|name| *name == month)? + 1;
    moment(year.parse().ok()?, month as i64, day.parse().ok()?, time)
}

/// "2026-12-24T02:07:36Z", in milliseconds.
fn iso_date(text: &str) -> Option<i64> {
    let (date, time) = text.trim_end_matches('Z').split_once('T')?;
    let mut date = date.split('-').map(|part| part.parse::<i64>().ok());
    moment(date.next()??, date.next()??, date.next()??, time.split('.').next()?)
}

fn moment(year: i64, month: i64, day: i64, time: &str) -> Option<i64> {
    let mut clock = time.split(':').map(|part| part.parse::<i64>().ok());
    let seconds = clock.next()?? * 3600 + clock.next()?? * 60 + clock.next()??;
    // Days since 1970, counting years from March so that a leap day is a year's last.
    let (year, month) = if month <= 2 { (year - 1, month + 9) } else { (year, month - 3) };
    let days = 365 * year + year.div_euclid(4) - year.div_euclid(100) + year.div_euclid(400) + (153 * month + 2) / 5 + day - 1 - 719_468;
    Some((days * 86_400 + seconds) * 1000)
}

/// The name OpenAI gives this kind of computer.
pub(super) fn target() -> Option<&'static str> {
    Some(match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => "x86_64-pc-windows-msvc",
        ("windows", "aarch64") => "aarch64-pc-windows-msvc",
        ("macos", "x86_64") => "x86_64-apple-darwin",
        ("macos", "aarch64") => "aarch64-apple-darwin",
        ("linux", "x86_64") => "x86_64-unknown-linux-musl",
        ("linux", "aarch64") => "aarch64-unknown-linux-musl",
        _ => return None,
    })
}

pub(crate) async fn newest(agent: Agent, places: &Places) -> Result<Release, String> {
    let client = client()?;
    let found = match agent {
        Agent::Codex => codex(&client).await,
        Agent::Claude => claude(&client, places).await,
    };
    match found {
        Ok(release) => Ok(release),
        Err(why) => from_npm(&client, agent).await.map_err(|_| why),
    }
}

async fn codex(client: &reqwest::Client) -> Result<Release, String> {
    let base = from(CODEX, "codex");
    let page = page(client, &format!("{base}/channels/latest")).await?;
    let said: Value = serde_json::from_str(&page.text).map_err(|_| "the answer wasn't understood".to_string())?;
    let version = said.get("tag_name").and_then(Value::as_str).and_then(|tag| Version::parse(tag.trim_start_matches("rust-v")).ok()).ok_or("the answer named no version")?;
    let package = target().and_then(|target| {
        let name = format!("codex-package-{target}.tar.gz");
        let asset = said.get("assets")?.as_array()?.iter().find(|asset| asset.get("name").and_then(Value::as_str) == Some(&name))?;
        let sha256 = checksum(asset.get("digest")?.as_str()?.strip_prefix("sha256:")?)?;
        Some(Package { url: format!("{base}/releases/{version}/{name}"), sha256 })
    });
    Ok(Release { version, out: page.changed, package })
}

async fn claude(client: &reqwest::Client, places: &Places) -> Result<Release, String> {
    let base = from(CLAUDE, "claude");
    let version = page(client, &format!("{base}/{}", claude_channel(places))).await?.text;
    let version = Version::parse(version.trim()).map_err(|_| "the answer named no version".to_string())?;
    let manifest = page(client, &format!("{base}/{version}/manifest.json")).await.ok().and_then(|page| serde_json::from_str::<Value>(&page.text).ok());
    let out = manifest.as_ref().and_then(|manifest| manifest.get("buildDate")).and_then(Value::as_str).and_then(iso_date);
    Ok(Release { version, out, package: None })
}

/// Which releases of Claude Code the person asked for in its own settings.
fn claude_channel(places: &Places) -> &'static str {
    let settings = places.home.as_ref().and_then(|home| std::fs::read(home.join(".claude").join("settings.json")).ok()).and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok());
    if settings.is_some_and(|settings| settings.get("autoUpdatesChannel").and_then(Value::as_str) == Some("stable")) { "stable" } else { "latest" }
}

async fn from_npm(client: &reqwest::Client, agent: Agent) -> Result<Release, String> {
    let said = page(client, &format!("{}/{}/latest", from(NPM, "npm"), package(agent))).await?.text;
    let version = serde_json::from_str::<Value>(&said).ok().and_then(|said| Version::parse(said.get("version")?.as_str()?).ok()).ok_or("the answer named no version")?;
    let package = match (agent, target()) {
        (Agent::Codex, Some(target)) => elsewhere(client, &version, target).await,
        _ => None,
    };
    Ok(Release { version, out: None, package })
}

/// The same package where Codex's code is kept, with the checksums beside it.
async fn elsewhere(client: &reqwest::Client, version: &Version, target: &str) -> Option<Package> {
    let base = format!("{}/rust-v{version}", from(CODEX_ELSEWHERE, "elsewhere"));
    let name = format!("codex-package-{target}.tar.gz");
    let sums = page(client, &format!("{base}/codex-package_SHA256SUMS")).await.ok()?.text;
    let sha256 = sums.lines().find_map(|line| {
        let (sum, file) = line.split_once(char::is_whitespace)?;
        (file.trim().trim_start_matches('*') == name).then(|| checksum(sum))?
    })?;
    Some(Package { url: format!("{base}/{name}"), sha256 })
}

fn checksum(text: &str) -> Option<String> {
    (text.len() == 64 && text.bytes().all(|byte| byte.is_ascii_hexdigit())).then(|| text.to_ascii_lowercase())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_are_read_as_both_makers_write_them() {
        assert_eq!(http_date("Wed, 23 Dec 2026 01:51:04 GMT"), Some(1_797_990_664_000));
        assert_eq!(iso_date("2026-12-24T02:07:36Z"), Some(1_798_078_056_000));
        assert_eq!(iso_date("2028-02-29T00:00:00.5Z"), Some(1_835_395_200_000));
        assert_eq!(http_date("yesterday"), None);
    }

    #[test]
    fn only_a_whole_checksum_counts() {
        assert_eq!(checksum(&"AB".repeat(32)), Some("ab".repeat(32)));
        assert_eq!(checksum("ab"), None);
        assert_eq!(checksum(&"xy".repeat(32)), None);
    }

    #[test]
    fn claude_follows_the_channel_the_person_chose() {
        let folder = tempfile::tempdir().unwrap();
        let places = Places::inside(folder.path());
        assert_eq!(claude_channel(&places), "latest");
        let settings = places.home.clone().unwrap().join(".claude");
        std::fs::create_dir_all(&settings).unwrap();
        std::fs::write(settings.join("settings.json"), r#"{"autoUpdatesChannel":"stable"}"#).unwrap();
        assert_eq!(claude_channel(&places), "stable");
    }
}
