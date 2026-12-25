use axum::{
    body::Body,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use futures_util::TryStreamExt;
use std::{path::PathBuf, sync::OnceLock};
use tokio::io::AsyncWriteExt;
use tokio_util::io::ReaderStream;

pub struct Settings {
    pub initial: Option<PathBuf>,
    pub smoke: Option<PathBuf>,
}
pub static SETTINGS: OnceLock<Settings> = OnceLock::new();
static WRITER: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

pub async fn open() -> Response {
    let Some(path) = SETTINGS.get().and_then(|s| {
        s.smoke
            .as_ref()
            .filter(|p| p.exists())
            .or(s.initial.as_ref())
    }) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    match tokio::fs::File::open(path).await {
        Ok(file) => Body::from_stream(ReaderStream::new(file)).into_response(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}
pub async fn save(body: Body) -> Response {
    let Some(settings) = SETTINGS.get() else {
        return StatusCode::FORBIDDEN.into_response();
    };
    let Ok(_lock) = WRITER.try_lock() else {
        return StatusCode::CONFLICT.into_response();
    };
    let target = if let Some(path) = &settings.smoke {
        path.clone()
    } else {
        let selected = tokio::task::spawn_blocking(|| {
            rfd::FileDialog::new()
                .set_title(crate::i18n::raw("Сохранить проект"))
                .add_filter(crate::i18n::raw("Проект ReArena"), &["arena"])
                .set_file_name(crate::i18n::raw("Проект.arena"))
                .save_file()
        })
        .await;
        let Ok(Some(path)) = selected else {
            return StatusCode::NO_CONTENT.into_response();
        };
        if !path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("arena"))
        {
            return StatusCode::BAD_REQUEST.into_response();
        }
        path
    };
    match persist(body, target).await {
        Ok(()) => StatusCode::CREATED.into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}
// Keep the previous file intact on cancellation, connection loss or disk errors.
async fn persist(body: Body, target: PathBuf) -> std::io::Result<()> {
    let dir = target.parent().ok_or(std::io::ErrorKind::InvalidInput)?;
    let (file, tmp) = tempfile::NamedTempFile::new_in(dir)?.into_parts();
    let mut file = tokio::io::BufWriter::new(tokio::fs::File::from_std(file));
    let mut chunks = body.into_data_stream();
    let mut size = 0usize;
    while let Some(bytes) = chunks.try_next().await.map_err(std::io::Error::other)? {
        file.write_all(&bytes).await?;
        size += bytes.len();
    }
    if size < 5 {
        return Err(std::io::ErrorKind::UnexpectedEof.into());
    }
    file.flush().await?;
    file.get_ref().sync_all().await?;
    drop(file);
    tmp.persist(target).map_err(|e| e.error)?;
    Ok(())
}
