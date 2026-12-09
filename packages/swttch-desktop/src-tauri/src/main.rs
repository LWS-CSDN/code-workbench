#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let (listener, app, service) = swttch_desktop_host::bind(3030).await?;
    println!("DESKTOP_PORT:{}", listener.local_addr()?.port());
    axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            swttch_desktop_host::shutdown_signal().await;
            service.stop().await;
        })
        .await?;
    Ok(())
}
