//! The AI chat's `web_fetch` (docs/ai-chat.md, Tools): a web page or file fetched for the model. The page is the live website and
//! can't fetch other sites, so the shell does, with these limits:
//!
//! - **Public addresses only**: `http` or `https`, to a host whose every address is public. Never this computer or the local
//!   network (the router, a printer, a local service): the model reads untrusted pages, and one must not steer it there. The
//!   addresses are checked once and the connection made to those same addresses, so a name can't resolve to a public address
//!   for the check and a private one for the request; each redirect is checked the same way.
//! - **Nothing of the person's**: no cookies, no saved sign-ins, no keys. A page that needs a sign-in is fetched signed out.
//! - **Not this computer by another name**: an address that is one of this computer's own (its public IPv6 address, say) is
//!   refused too, found by asking the system which address it would send from.
//! - **No proxy**: a proxy would look the name up again itself, past the check.
//! - **Bounded**: at most `MAX_BYTES` (what is past it is cut off and said to be), `MAX_REDIRECTS` redirects, `TIMEOUT` in all.
//! - **Stoppable**: run under the page's id, so Stop (`llm_cancel`) ends it.

use crate::llm::{failure, Requests};
use serde::Serialize;
use std::net::{IpAddr, Ipv4Addr, SocketAddr, ToSocketAddrs};
use std::net::UdpSocket;
use std::time::{Duration, Instant};
use tauri::State;

/// The most of a page or file that is read.
const MAX_BYTES: usize = 20 * 1024 * 1024;
const MAX_REDIRECTS: usize = 5;
const TIMEOUT: Duration = Duration::from_secs(30);
const USER_AGENT: &str = concat!("Mozilla/5.0 (compatible; GolemDocs/", env!("CARGO_PKG_VERSION"), "; +https://golemdocs.com)");

/// What came back. `url`: where it ended up, after redirects; `body`: its bytes, as base64 (`vault::base64_encode`).
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Fetched {
    status: u16,
    url: String,
    content_type: String,
    body: String,
    truncated: bool,
}

/// Whether an address is on the public internet: not this computer, the local network, link-local, multicast or reserved.
fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => public_v4(v4),
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return public_v4(v4);
            }
            let s = v6.segments();
            // NAT64 (64:ff9b::/96) and IPv4-translated (::ffff:0:0/96) addresses stand for the IPv4 address in their last 32 bits.
            if (s[..6] == [0x64, 0xff9b, 0, 0, 0, 0]) || (s[..6] == [0, 0, 0, 0, 0xffff, 0]) {
                return public_v4(Ipv4Addr::new((s[6] >> 8) as u8, s[6] as u8, (s[7] >> 8) as u8, s[7] as u8));
            }
            let first = s[0];
            !(v6.is_unspecified()
                || v6.is_loopback()
                || v6.is_multicast()
                || (first & 0xfe00) == 0xfc00 // unique local, fc00::/7
                || (first & 0xffc0) == 0xfe80 // link-local, fe80::/10
                || (first & 0xffc0) == 0xfec0 // site-local (old), fec0::/10
                || v6.segments()[..6] == [0, 0, 0, 0, 0, 0] // IPv4-compatible (old)
                || (first == 0x2001 && v6.segments()[1] == 0x0db8)) // documentation
        }
    }
}

fn public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(ip.is_unspecified()
        || ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.is_documentation()
        || a == 0
        || (a == 100 && (64..128).contains(&b)) // shared address space (carrier NAT), 100.64.0.0/10
        || (a == 192 && b == 0 && c == 0) // IETF protocol assignments
        || (a == 198 && (18..20).contains(&b)) // benchmarking
        || a >= 240) // reserved
}

/// The address the page asked for, if it may be fetched: `http` or `https`, no user name or password, a host that isn't named as
/// local. Its addresses are checked by `resolve`.
fn checked_url(raw: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(raw.trim()).map_err(|_| format!("Not a web address: {raw}"))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("Only http and https addresses can be fetched".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("An address with a user name or password isn't fetched".into());
    }
    let host = url.host_str().unwrap_or("").trim_end_matches('.').to_ascii_lowercase();
    if host.is_empty() {
        return Err(format!("No site in the address: {raw}"));
    }
    let local_name = host == "localhost" || [".localhost", ".local", ".internal", ".home.arpa", ".lan"].iter().any(|end| host.ends_with(end));
    if local_name {
        return Err("Addresses on this computer or the local network aren't fetched".into());
    }
    Ok(url)
}

/// The addresses a URL's host has, all of them public; or why not.
fn resolve(url: &reqwest::Url) -> Result<Vec<SocketAddr>, String> {
    let host = url.host_str().unwrap_or("");
    let port = url.port_or_known_default().unwrap_or(443);
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    let addrs: Vec<SocketAddr> = match bare.parse::<IpAddr>() {
        Ok(ip) => vec![SocketAddr::new(ip, port)],
        Err(_) => (bare, port).to_socket_addrs().map_err(|e| format!("Couldn't find {host}: {e}"))?.collect(),
    };
    if addrs.is_empty() {
        return Err(format!("Couldn't find {host}"));
    }
    if addrs.iter().any(|a| !public_ip(a.ip()) || own_address(a.ip())) {
        return Err("Addresses on this computer or the local network aren't fetched".into());
    }
    Ok(addrs)
}

/// Whether an address is one of this computer's own: the system would send to it from that same address. (A UDP "connect" only
/// picks the route; nothing is sent.)
fn own_address(ip: IpAddr) -> bool {
    let any: IpAddr = if ip.is_ipv4() { Ipv4Addr::UNSPECIFIED.into() } else { std::net::Ipv6Addr::UNSPECIFIED.into() };
    let Ok(socket) = UdpSocket::bind(SocketAddr::new(any, 0)) else { return false };
    socket.connect(SocketAddr::new(ip, 9)).is_ok() && socket.local_addr().map(|local| local.ip() == ip).unwrap_or(false)
}

/// One request to `url`, connecting only to `addrs` and never through a proxy, following no redirects itself, within `left`.
fn client_for(url: &reqwest::Url, addrs: &[SocketAddr], left: Duration) -> Result<reqwest::Client, String> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let mut builder = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15).min(left))
        .timeout(left)
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(USER_AGENT);
    if let Some(host) = url.host_str() {
        if host.parse::<IpAddr>().is_err() {
            builder = builder.resolve_to_addrs(host, addrs);
        }
    }
    builder.build().map_err(|e| e.to_string())
}

async fn fetch(raw: String) -> Result<Fetched, String> {
    let mut url = checked_url(&raw).map_err(|e| failure(0, &e))?;
    let deadline = Instant::now() + TIMEOUT;
    let left = || deadline.checked_duration_since(Instant::now()).filter(|d| !d.is_zero()).ok_or_else(|| failure(0, "The site took too long to answer"));
    for _ in 0..=MAX_REDIRECTS {
        let lookup = url.clone();
        let addrs = tauri::async_runtime::spawn_blocking(move || resolve(&lookup)).await.map_err(|e| failure(0, &e.to_string()))?.map_err(|e| failure(0, &e))?;
        let client = client_for(&url, &addrs, left()?).map_err(|e| failure(0, &e))?;
        let mut response = client
            .get(url.clone())
            .header("accept", "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8")
            .send()
            .await
            .map_err(|e| failure(0, &e.to_string()))?;
        let status = response.status().as_u16();
        if (300..400).contains(&status) {
            let location = response.headers().get("location").and_then(|v| v.to_str().ok()).unwrap_or("");
            let next = url.join(location).map_err(|_| failure(status, "The site redirected to an address that isn't one"))?;
            url = checked_url(next.as_str()).map_err(|e| failure(status, &e))?;
            continue;
        }
        let content_type = response.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
        let mut body: Vec<u8> = Vec::new();
        let mut truncated = false;
        while let Some(chunk) = response.chunk().await.map_err(|e| failure(status, &e.to_string()))? {
            let room = MAX_BYTES - body.len();
            if chunk.len() > room {
                body.extend_from_slice(&chunk[..room]);
                truncated = true;
                break;
            }
            body.extend_from_slice(&chunk);
        }
        return Ok(Fetched { status, url: url.to_string(), content_type, body: crate::vault::base64_encode(&body), truncated });
    }
    Err(failure(0, "The site redirected too many times"))
}

/// Fetches a web page or file for the chat's model (see the module's comment). `id` names it for `llm_cancel`. A failure is
/// `{"status", "body"}` JSON, as the model calls' are; a page that answers with an error status is returned, not failed.
#[tauri::command]
pub async fn web_fetch(url: String, id: String, requests: State<'_, Requests>) -> Result<Fetched, String> {
    requests.cancellable(&id, fetch(url)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_public_addresses_are_fetched() {
        for ip in ["127.0.0.1", "10.0.0.1", "172.16.5.4", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:192.168.0.1", "64:ff9b::a00:1", "::ffff:0:c0a8:1"] {
            assert!(!public_ip(ip.parse().unwrap()), "{ip} should not be public");
        }
        for ip in ["1.1.1.1", "93.184.216.34", "2606:4700:4700::1111", "::ffff:8.8.8.8"] {
            assert!(public_ip(ip.parse().unwrap()), "{ip} should be public");
        }
    }

    #[test]
    fn addresses_are_checked_before_any_request() {
        assert!(checked_url("https://example.com/a?b=c").is_ok());
        assert!(checked_url("ftp://example.com/").is_err());
        assert!(checked_url("file:///etc/passwd").is_err());
        assert!(checked_url("https://user:pw@example.com/").is_err());
        assert!(checked_url("http://localhost:3000/").is_err());
        assert!(checked_url("http://printer.local/").is_err());
        assert!(checked_url("http://router.lan/").is_err());
        assert!(resolve(&checked_url("http://127.0.0.1:8080/").unwrap()).is_err());
        assert!(resolve(&checked_url("http://[::1]/").unwrap()).is_err());
        assert!(resolve(&checked_url("http://192.168.0.1/").unwrap()).is_err());
        assert_eq!(resolve(&checked_url("http://1.1.1.1/").unwrap()).unwrap(), vec!["1.1.1.1:80".parse().unwrap()]);
    }

    #[test]
    fn this_computers_own_addresses_are_its_own() {
        assert!(own_address("127.0.0.1".parse().unwrap()));
        assert!(!own_address("1.1.1.1".parse().unwrap()));
    }
}
