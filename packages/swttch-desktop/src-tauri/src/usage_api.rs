use crate::{
    api::{body, csrf, fail, method, reply, ApiError},
    service::{Client, Service},
};
use axum::{extract::Request, http::Method, response::Response};
use serde_json::json;
use std::sync::Arc;
pub async fn dispatch(
    service: Arc<Service>,
    req: Request,
    client: &Client,
    path: &str,
) -> Result<Response, ApiError> {
    let refresh = path.ends_with("refreshes");
    method(&req, if refresh { &["POST"] } else { &["GET"] })?;
    if refresh {
        csrf(&req, client)?;
    }
    if path.starts_with("/desktop-api/provider-usage") {
        return Ok(reply(200, service.usage.live(refresh).await));
    }
    let data = if req.method() == Method::POST {
        body(req, 8192).await?
    } else {
        json!({})
    };
    let accounts = service
        .backend
        .rpc("GET_ACCOUNTS", json!({}), 15000)
        .await?;
    if accounts["status"] != "ok" {
        return Err(fail(
            502,
            accounts["error"]
                .as_str()
                .unwrap_or("계정을 조회하지 못했습니다."),
        ));
    }
    let account = data["accountId"].as_str();
    let rows = accounts["accounts"].as_array().cloned().unwrap_or_default();
    if account.is_some_and(|id| !rows.iter().any(|row| row["id"] == id)) {
        return Err(fail(400, "저장된 계정을 선택해 주세요."));
    }
    Ok(reply(
        200,
        service.usage.accounts(&rows, refresh, account).await,
    ))
}
