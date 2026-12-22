#[tokio::main(worker_threads = 2)]
async fn main() -> std::io::Result<()> {
    deviceforge_mcp_adapters::run(deviceforge_mcp_adapters::Profile::Compat).await
}
