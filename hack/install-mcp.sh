#!/bin/bash

install_mcp_servers() {
    echo "🔧 Installing MCP servers..."
    
    # Install Python MCP server for AIOps
    cd services/mcp-aiops-server
    pip install -r requirements.txt
    
    # Build and push MCP server image
    docker build -t ghcr.io/your-org/mcp-aiops-server:latest .
    docker push ghcr.io/your-org/mcp-aiops-server:latest
    
    cd ../..
    
    echo "✅ MCP servers installed"
}

configure_refact_agent() {
    echo "🤖 Configuring Refact Agent with MCP..."
    
    # Apply MCP configuration
    kubectl apply -f apps/agent/refact-agent-mcp.yaml
    
    # Wait for agent to be ready
    kubectl wait --for=condition=ready pod -l app=refact-agent -n platform-agent --timeout=300s
    
    echo "✅ Refact Agent configured with MCP tools"
}

# Add to main installation
main() {
    check_prerequisites
    install_tools
    build_services
    install_mcp_servers  # ← НОВАЯ ФУНКЦИЯ
    configure_platform
    create_cluster
    install_argocd
    configure_refact_agent  # ← НОВАЯ ФУНКЦИЯ  
    bootstrap_platform
}