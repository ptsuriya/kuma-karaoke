use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum MediaSource {
    #[serde(rename = "midi")]
    Midi,
    #[serde(rename = "local_audio")]
    LocalAudio,
    #[serde(rename = "local_video")]
    LocalVideo,
    #[serde(rename = "youtube")]
    Youtube,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum RequestStatus {
    Pending,
    Accepted,
    Queued,
    Preparing,
    Ready,
    Playing,
    Completed,
    Cancelled,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SongRequest {
    pub request_id: String,
    pub session_id: String,
    pub guest_id: String,
    pub singer_name: String,
    pub song_id: String,
    pub media_source: MediaSource,
    pub pitch_adj: i32,
    pub tempo_adj: f64,
    pub timestamp: String,
    pub status: RequestStatus,
    pub idempotency_key: String,
}

impl SongRequest {
    pub fn validate(&self) -> Result<(), String> {
        if self.request_id.trim().is_empty() {
            return Err("requestId must not be empty".to_string());
        }
        if self.session_id.trim().is_empty() {
            return Err("sessionId must not be empty".to_string());
        }
        if self.guest_id.trim().is_empty() {
            return Err("guestId must not be empty".to_string());
        }
        if self.singer_name.is_empty() {
            return Err("singerName must not be empty".to_string());
        }
        if self.song_id.is_empty() {
            return Err("songId must not be empty".to_string());
        }
        if self.pitch_adj < -12 || self.pitch_adj > 12 {
            return Err("pitchAdj must be between -12 and 12".to_string());
        }
        if self.tempo_adj < 0.5 || self.tempo_adj > 2.0 {
            return Err("tempoAdj must be between 0.5 and 2.0".to_string());
        }
        if self.timestamp.trim().is_empty() {
            return Err("timestamp must not be empty".to_string());
        }
        if self.idempotency_key.is_empty() {
            return Err("idempotencyKey must not be empty".to_string());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn fixtures_dir(kind: &str) -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../packages/protocol/fixtures")
            .join(kind)
    }

    #[test]
    fn valid_fixtures_deserialize_and_validate() {
        let dir = fixtures_dir("valid");
        let mut names: Vec<_> = fs::read_dir(&dir)
            .unwrap_or_else(|e| panic!("read fixtures dir {}: {e}", dir.display()))
            .map(|e| e.unwrap().path())
            .filter(|p| p.extension().and_then(|s| s.to_str()) == Some("json"))
            .collect();
        names.sort();
        assert!(!names.is_empty(), "no valid fixtures found in {}", dir.display());
        for path in names {
            let data = fs::read_to_string(&path)
                .unwrap_or_else(|e| panic!("read {}: {e}", path.display()));
            let req: SongRequest = serde_json::from_str(&data)
                .unwrap_or_else(|e| panic!("deserialize {}: {e}", path.display()));
            req.validate()
                .unwrap_or_else(|e| panic!("validate {}: {e}", path.display()));
        }
    }

    #[test]
    fn invalid_fixtures_fail_deserialize_or_validate() {
        let dir = fixtures_dir("invalid");
        let mut names: Vec<_> = fs::read_dir(&dir)
            .unwrap_or_else(|e| panic!("read fixtures dir {}: {e}", dir.display()))
            .map(|e| e.unwrap().path())
            .filter(|p| p.extension().and_then(|s| s.to_str()) == Some("json"))
            .collect();
        names.sort();
        assert!(!names.is_empty(), "no invalid fixtures found in {}", dir.display());
        for path in names {
            let data = fs::read_to_string(&path)
                .unwrap_or_else(|e| panic!("read {}: {e}", path.display()));
            let failed = match serde_json::from_str::<SongRequest>(&data) {
                Err(_) => true,
                Ok(req) => req.validate().is_err(),
            };
            assert!(failed, "expected fixture to fail: {}", path.display());
        }
    }
}
