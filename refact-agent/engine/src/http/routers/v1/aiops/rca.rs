use axum::{routing::get, Json, Router};
use serde::Serialize;

#[derive(Serialize)]
pub struct RcaResponse {
  pub incident_id: String,
  pub path: Vec<String>,
  pub confidence: f32,
}

pub fn router() -> Router {
  Router::new().route("/api/incidents/:id/rca", get(get_rca))
}

async fn get_rca(axum::extract::Path(id): axum::extract::Path<String>) -> Json<RcaResponse> {
  Json(RcaResponse {
    incident_id: id,
    path: vec!["frontend".into(),"api".into(),"db".into()],
    confidence: 0.7,
  })
}
