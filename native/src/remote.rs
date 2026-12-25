//! Separate revocable-at-process-exit capability for phone and desktop remotes.
//! The operator consumes a bounded queue on the GUI thread. Never mutate the
//! project on an HTTP worker or replay commands after a stalled show.
use axum::{
    body::to_bytes,
    extract::Request,
    http::{header, HeaderValue, Method, StatusCode},
    response::{Html, IntoResponse, Response},
    Json,
};
use serde::Deserialize;
use serde_json::Value;
use std::{
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};
use uuid::Uuid;

static KEY: LazyLock<String> = LazyLock::new(|| Uuid::new_v4().to_string());
static STATUS: Mutex<Value> = Mutex::new(Value::Null);
static QUEUE: Mutex<Vec<(Instant, String)>> = Mutex::new(Vec::new());
const TTL: Duration = Duration::from_secs(2);

pub fn key() -> String {
    (*KEY).clone()
}
pub fn state(status: Value) {
    *STATUS.lock().unwrap() = status;
}
pub fn drain() -> Vec<String> {
    let mut q = QUEUE.lock().unwrap();
    q.drain(..)
        .filter(|(at, _)| at.elapsed() < TTL)
        .map(|(_, cmd)| cmd)
        .collect()
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Action {
    command: String,
}
fn valid(cmd: &str) -> bool {
    if matches!(
        cmd,
        "prev" | "next" | "go" | "exit" | "black" | "slide-prev" | "slide-next"
    ) {
        return true;
    }
    if let Some((action, token)) = cmd.strip_prefix("media ").and_then(|v| v.split_once(' ')) {
        return matches!(
            action,
            "play" | "pause" | "restart" | "stop" | "ahead" | "back"
        ) && STATUS.lock().unwrap()["videos"]
            .as_array()
            .is_some_and(|rows| rows.iter().any(|v| v["token"] == token));
    }
    let Some(index) = cmd.strip_prefix("cue ") else {
        return false;
    };
    if index.len() > 6 || index.is_empty() || !index.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let status = STATUS.lock().unwrap();
    let len = status["cues"].as_array().map_or(0, Vec::len);
    index.parse::<usize>().is_ok_and(|n| n < len)
}
pub async fn dispatch(req: Request) -> Response {
    let public = req.method() == Method::GET && req.uri().path() == "/remote";
    let mut response = if public {
        Html(include_str!("../../remote.html")).into_response()
    } else {
        api(req).await
    };
    let h = response.headers_mut();
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(
        header::CONTENT_TYPE,
        if public {
            HeaderValue::from_static("text/html; charset=utf-8")
        } else {
            HeaderValue::from_static("application/json")
        },
    );
    h.insert("referrer-policy", HeaderValue::from_static("no-referrer"));
    h.insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    h.insert("x-frame-options", HeaderValue::from_static("DENY"));
    h.insert("content-security-policy",HeaderValue::from_static("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"));
    response
}
async fn api(req: Request) -> Response {
    let auth = req
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "));
    // No cookies, query credentials, cross-origin preflight or form POSTs.
    if auth != Some(KEY.as_str())
        || req
            .headers()
            .get("sec-fetch-site")
            .is_some_and(|v| v != "same-origin" && v != "none")
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    match (req.method(), req.uri().path()) {
        (&Method::GET, "/remote/state") => {
            let state = STATUS.lock().unwrap().clone();
            if state.is_null() {
                return StatusCode::SERVICE_UNAVAILABLE.into_response();
            }
            Json(state).into_response()
        }
        (&Method::POST, "/remote/action") => {
            let json = req
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|h| h.to_str().ok())
                .and_then(|s| s.split(';').next())
                .is_some_and(|v| v.trim().eq_ignore_ascii_case("application/json"));
            if !json {
                return StatusCode::UNSUPPORTED_MEDIA_TYPE.into_response();
            }
            let Ok(bytes) = to_bytes(req.into_body(), 256).await else {
                return StatusCode::PAYLOAD_TOO_LARGE.into_response();
            };
            let Ok(action) = serde_json::from_slice::<Action>(&bytes) else {
                return StatusCode::BAD_REQUEST.into_response();
            };
            if !valid(&action.command) {
                return StatusCode::BAD_REQUEST.into_response();
            }
            let mut q = QUEUE.lock().unwrap();
            q.retain(|(at, _)| at.elapsed() < TTL);
            if action.command == "black" {
                q.clear()
            }
            if q.len() >= 8 {
                return StatusCode::TOO_MANY_REQUESTS.into_response();
            }
            q.push((Instant::now(), action.command));
            StatusCode::ACCEPTED.into_response()
        }
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    fn send(token: &str, cmd: &str) -> Request {
        Request::builder()
            .method(Method::POST)
            .uri("/remote/action")
            .header(header::AUTHORIZATION, format!("Bearer {token}"))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(serde_json::json!({"command":cmd}).to_string()))
            .unwrap()
    }
    #[tokio::test]
    async fn permissions_queue_and_validation() {
        state(serde_json::json!({"cues":["One","Two"]}));
        assert_eq!(dispatch(send("viewer", "go")).await.status(), 403);
        let mut cross = send(&key(), "go");
        cross
            .headers_mut()
            .insert("sec-fetch-site", HeaderValue::from_static("cross-site"));
        assert_eq!(dispatch(cross).await.status(), 403);
        for invalid in ["save", "cue -1", "cue 2", "go;black", ""] {
            assert_eq!(dispatch(send(&key(), invalid)).await.status(), 400);
        }
        assert_eq!(dispatch(send(&key(), "cue 1")).await.status(), 202);
        assert_eq!(drain(), vec!["cue 1"]);
        for _ in 0..8 {
            assert_eq!(dispatch(send(&key(), "next")).await.status(), 202);
        }
        assert_eq!(dispatch(send(&key(), "go")).await.status(), 429);
        assert_eq!(dispatch(send(&key(), "black")).await.status(), 202);
        assert_eq!(drain(), vec!["black"]);
    }
}
