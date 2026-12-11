        if suffix == "cli-update" {
            method(&req, &["GET", "POST"])?;
            if verb == Method::POST {
                csrf(&req, client)?;
            }
            let info = rpc(&service, "GET_CLI_UPDATE_INFO", json!({})).await?;
            if verb == Method::GET {
                return Ok(reply(200, info));
            }
            let requested = body(req, 8192).await?;
            let target = match info["updateMode"].as_str() {
                Some("versioned") if info["latest"].is_string() => json!({"version": info["latest"]}),
                Some("simple") => json!({}),
                _ => return Err(fail(409, "当前安装方式无法自动更新。")),
            };
            if info["updatable"] != true || requested != target {
                return Err(fail(409, "可用更新已变更，请重新检测。"));
            }
            let result = service.backend.rpc("UPDATE_CLI", target, 210000).await
                .map_err(|e| ApiError::new(502, e.to_string()))?;
            if result["status"] != "ok" {
                return Err(fail(502, result["error"].as_str().unwrap_or("Claude Code 更新失败。")));
            }
            return Ok(reply(200, result));
        }
