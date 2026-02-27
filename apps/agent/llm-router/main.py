# =============================================================================
# ПУТЬ: apps/agent/llm-router/main.py
# 
# Cost-Aware LLM Router - 2026 Edition with Latest Ollama Models
# Routes tasks between modern open-source models
# =============================================================================
"""
Cost-Aware LLM Router - Modern Ollama models (2026)
Routes simple tasks to small models, complex to large - 100% FREE!

Model Selection (по итогам анализа рынка 2026):
- SMALL:  DeepSeek-R1 1.5B - лучший reasoning в 1-2B классе
- MEDIUM: Qwen 2.5 3B - мультиязычный, отличный для кода
- LARGE:  Llama 3.2 3B - универсальная качественная модель
- EXPERT: DeepSeek-R1 7B - топ reasoning и coding
"""
import logging
from datetime import datetime
from typing import Dict, List, Optional, Literal
from enum import Enum
import time
import os

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from prometheus_client import Counter, Histogram, Gauge, generate_latest
import httpx

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="Cost-Aware LLM Router (Ollama 2026)")

# Environment configuration
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://ollama.platform-ml:11434")
LLM_BACKEND = os.getenv("LLM_BACKEND", "ollama")  # ollama, anthropic, auto

# Metrics
REQUESTS_TOTAL = Counter('llm_requests_total', 'Total LLM requests', ['model', 'complexity'])
TOKENS_TOTAL = Counter('llm_tokens_total', 'Total tokens processed', ['model', 'type'])
LATENCY = Histogram('llm_request_duration_seconds', 'Request duration', ['model'])
RESOURCE_USAGE = Gauge('llm_resource_usage', 'Resource usage estimate', ['model'])

# ============================================================================
# 2026 MODEL SELECTION - Based on Latest Benchmarks
# ============================================================================
# Критерии выбора:
# - DeepSeek-R1: Лидер в reasoning/coding (превосходит многие закрытые модели)
# - Qwen 2.5: Отличная мультиязычность, код, математика
# - Llama 3.2: Проверенная универсальная модель
# - Phi-4: Эффективная reasoning модель от Microsoft
# ============================================================================

MODELS = {
    # Маленькая модель для простых задач (~2-5 GB RAM)
    "small": "deepseek-r1:1.5b",   # DeepSeek-R1 1.5B - chain-of-thought reasoning
    
    # Средняя модель для базовых задач (~3-6 GB RAM)  
    "medium": "qwen2.5:3b",         # Qwen 2.5 3B - multilingual, great for code
    
    # Большая модель для сложных задач (~6-10 GB RAM)
    "large": "llama3.2:3b",         # Llama 3.2 3B - reliable general model
    
    # Экспертная модель для критических задач (~10-15 GB RAM)
    "expert": "deepseek-r1:7b"      # DeepSeek-R1 7B - top reasoning/coding
}

# Альтернативные модели (если основные недоступны)
FALLBACK_MODELS = {
    "small": ["phi3:mini", "gemma2:2b", "qwen2.5:1.5b"],
    "medium": ["phi3:3.8b", "gemma2:2b", "llama3.2:1b"],
    "large": ["qwen2.5:7b", "gemma2:9b", "mistral:7b"],
    "expert": ["llama3.1:8b", "qwen2.5:14b", "phi4:14b"]
}

class ModelTier(str, Enum):
    SMALL = "small"
    MEDIUM = "medium"
    LARGE = "large"
    EXPERT = "expert"

class TaskComplexity(str, Enum):
    SIMPLE = "simple"       # Listing, reading, basic queries
    MEDIUM = "medium"       # Analysis, correlation, planning
    COMPLEX = "complex"     # Multi-step reasoning, debugging
    CRITICAL = "critical"   # Production changes, migrations

class LLMRequest(BaseModel):
    task: str
    context: Optional[str] = None
    max_tokens: int = 2000
    require_approval: bool = False
    force_model: Optional[ModelTier] = None

class LLMResponse(BaseModel):
    response: str
    routing: Dict
    resource_savings: Optional[Dict] = None

class ComplexityAnalyzer:
    """Analyzes task complexity to route to appropriate model tier"""
    
    SIMPLE_KEYWORDS = [
        "list", "show", "get", "fetch", "retrieve", "read", "view",
        "what is", "when", "where", "who", "status", "current"
    ]
    
    MEDIUM_KEYWORDS = [
        "analyze", "explain", "compare", "summarize", "recommend",
        "correlate", "pattern", "trend", "why", "how does"
    ]
    
    COMPLEX_KEYWORDS = [
        "debug", "troubleshoot", "root cause", "optimize", "design",
        "architecture", "multi-step", "reasoning", "solve", "fix"
    ]
    
    CRITICAL_KEYWORDS = [
        "deploy", "delete", "remove", "production", "rollback",
        "migrate", "upgrade", "downgrade", "critical"
    ]
    
    def analyze(self, task: str) -> TaskComplexity:
        """Analyze task complexity using heuristics"""
        
        task_lower = task.lower()
        
        # Quick heuristic-based analysis
        if any(kw in task_lower for kw in self.CRITICAL_KEYWORDS):
            return TaskComplexity.CRITICAL
        
        if any(kw in task_lower for kw in self.COMPLEX_KEYWORDS):
            return TaskComplexity.COMPLEX
        
        if any(kw in task_lower for kw in self.MEDIUM_KEYWORDS):
            return TaskComplexity.MEDIUM
        
        if any(kw in task_lower for kw in self.SIMPLE_KEYWORDS):
            return TaskComplexity.SIMPLE
        
        # Default to MEDIUM if unsure
        return TaskComplexity.MEDIUM

class OllamaRouter:
    """Routes tasks to appropriate Ollama model based on complexity"""
    
    def __init__(self):
        self.analyzer = ComplexityAnalyzer()
        self.requests_count = 0
        self.total_duration = 0.0
        self.available_models = set()
    
    async def check_model_availability(self, model: str) -> bool:
        """Check if model is available in Ollama"""
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                response = await client.get(f"{OLLAMA_URL}/api/tags")
                if response.status_code == 200:
                    models = response.json().get("models", [])
                    available = [m['name'] for m in models]
                    return any(model in m for m in available)
        except:
            pass
        return False
    
    async def get_best_available_model(self, tier: str) -> str:
        """Get best available model for tier (with fallbacks)"""
        primary = MODELS[tier]
        
        # Check primary model
        if await self.check_model_availability(primary):
            return primary
        
        # Try fallbacks
        for fallback in FALLBACK_MODELS.get(tier, []):
            if await self.check_model_availability(fallback):
                logger.warning(f"Primary model {primary} not available, using fallback {fallback}")
                return fallback
        
        # Last resort: return primary anyway (will try to pull)
        logger.warning(f"No models available for tier {tier}, will attempt to use {primary}")
        return primary
    
    def select_model(self, complexity: TaskComplexity, require_approval: bool = False) -> ModelTier:
        """Select model tier based on complexity"""
        
        if complexity == TaskComplexity.CRITICAL or require_approval:
            return ModelTier.EXPERT  # Use best model for critical tasks
        elif complexity == TaskComplexity.COMPLEX:
            return ModelTier.LARGE
        elif complexity == TaskComplexity.MEDIUM:
            return ModelTier.MEDIUM
        else:  # SIMPLE
            return ModelTier.SMALL
    
    async def route_and_execute(
        self,
        task: str,
        context: Optional[str] = None,
        max_tokens: int = 2000,
        require_approval: bool = False,
        force_model: Optional[ModelTier] = None
    ) -> Dict:
        """Route request to appropriate model and execute"""
        
        # Determine routing
        if force_model:
            tier = force_model
            complexity = TaskComplexity.SIMPLE  # placeholder
        else:
            complexity = self.analyzer.analyze(task)
            tier = self.select_model(complexity, require_approval)
        
        # Get best available model for tier
        model = await self.get_best_available_model(tier.value)
        
        logger.info(f"Routing to {tier.value.upper()} model ({model}) - complexity: {complexity.value}")
        
        # Build prompt
        prompt = task
        if context:
            prompt = f"Context:\n{context}\n\nTask:\n{task}"
        
        # Execute request to Ollama
        start_time = time.time()
        
        try:
            async with httpx.AsyncClient(timeout=120.0) as client:
                response = await client.post(
                    f"{OLLAMA_URL}/api/generate",
                    json={
                        "model": model,
                        "prompt": prompt,
                        "stream": False,
                        "options": {
                            "num_predict": max_tokens,
                            "temperature": 0.7
                        }
                    }
                )
                
                if response.status_code != 200:
                    raise HTTPException(
                        status_code=response.status_code,
                        detail=f"Ollama error: {response.text}"
                    )
                
                result = response.json()
                duration = time.time() - start_time
            
            # Extract response
            response_text = result.get("response", "")
            
            # Extract token counts (if available)
            eval_count = result.get("eval_count", 0)
            prompt_eval_count = result.get("prompt_eval_count", 0)
            
            # Update metrics
            REQUESTS_TOTAL.labels(model=tier.value, complexity=complexity.value).inc()
            TOKENS_TOTAL.labels(model=tier.value, type="input").inc(prompt_eval_count)
            TOKENS_TOTAL.labels(model=tier.value, type="output").inc(eval_count)
            LATENCY.labels(model=tier.value).observe(duration)
            
            # Estimate resource usage (relative units based on model size)
            resource_units = {
                "small": 1.5,   # DeepSeek-R1 1.5B
                "medium": 3.0,  # Qwen 2.5 3B
                "large": 3.5,   # Llama 3.2 3B
                "expert": 7.0   # DeepSeek-R1 7B
            }
            RESOURCE_USAGE.labels(model=tier.value).set(resource_units[tier.value])
            
            self.requests_count += 1
            self.total_duration += duration
            
            logger.info(
                f"Request completed: model={tier.value}, "
                f"tokens={prompt_eval_count}+{eval_count}, "
                f"duration={duration:.2f}s"
            )
            
            return {
                "response": response_text,
                "routing": {
                    "model": model,
                    "tier": tier.value,
                    "complexity": complexity.value,
                    "input_tokens": prompt_eval_count,
                    "output_tokens": eval_count,
                    "duration_seconds": round(duration, 2)
                },
                "resource_savings": self._calculate_savings(tier.value, duration)
            }
            
        except httpx.TimeoutException:
            logger.error(f"Ollama request timeout for model {model}")
            raise HTTPException(status_code=504, detail="LLM request timeout")
        except Exception as e:
            logger.error(f"LLM request failed: {e}")
            raise HTTPException(status_code=500, detail=str(e))
    
    def _calculate_savings(self, tier_used: str, duration: float) -> Dict:
        """Calculate resource savings vs always using expert model"""
        
        # Estimate relative resource usage
        resource_cost = {
            "small": 1.5,
            "medium": 3.0,
            "large": 3.5,
            "expert": 7.0
        }
        
        actual_cost = resource_cost[tier_used]
        expert_cost = resource_cost["expert"]
        
        savings = expert_cost - actual_cost
        savings_percent = (savings / expert_cost * 100) if expert_cost > 0 else 0
        
        return {
            "saved_resource_units": round(savings, 1),
            "saved_percent": round(savings_percent, 1),
            "vs_model": "expert",
            "description": f"Using {tier_used} instead of expert saves {savings_percent:.0f}% resources"
        }

# Global router instance
router = OllamaRouter()

@app.on_event("startup")
async def startup_event():
    """Check Ollama connection on startup"""
    logger.info("=== LLM Router Starting (2026 Edition) ===")
    logger.info(f"Ollama URL: {OLLAMA_URL}")
    logger.info(f"LLM Backend: {LLM_BACKEND}")
    logger.info("Configured models:")
    for tier, model in MODELS.items():
        logger.info(f"  {tier.upper():8s} -> {model}")
    
    logger.info("\nChecking Ollama connection...")
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            response = await client.get(f"{OLLAMA_URL}/api/tags")
            if response.status_code == 200:
                models = response.json().get("models", [])
                model_names = [m['name'] for m in models]
                logger.info(f"✓ Connected to Ollama. Available models: {model_names}")
                
                # Check which of our configured models are available
                for tier, model in MODELS.items():
                    available = any(model in m for m in model_names)
                    status = "✓" if available else "✗"
                    logger.info(f"  {status} {tier}: {model}")
                    
            else:
                logger.warning(f"Ollama connection issue: {response.status_code}")
    except Exception as e:
        logger.error(f"Cannot connect to Ollama: {e}")
        logger.warning("Router will start anyway, but LLM requests will fail")

@app.post("/complete", response_model=LLMResponse)
async def complete_request(request: LLMRequest):
    """
    Complete an LLM request with intelligent routing
    
    - Automatically selects best model based on task complexity
    - Can force specific model tier if needed
    - Returns cost savings information
    """
    result = await router.route_and_execute(
        task=request.task,
        context=request.context,
        max_tokens=request.max_tokens,
        require_approval=request.require_approval,
        force_model=request.force_model
    )
    
    return result

@app.get("/models")
async def list_models():
    """List configured Ollama models and their availability"""
    models_status = {}
    
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            response = await client.get(f"{OLLAMA_URL}/api/tags")
            if response.status_code == 200:
                available = [m['name'] for m in response.json().get("models", [])]
                
                for tier, model in MODELS.items():
                    is_available = any(model in m for m in available)
                    models_status[tier] = {
                        "model": model,
                        "available": is_available,
                        "fallbacks": FALLBACK_MODELS.get(tier, [])
                    }
    except:
        for tier, model in MODELS.items():
            models_status[tier] = {
                "model": model,
                "available": False,
                "fallbacks": FALLBACK_MODELS.get(tier, [])
            }
    
    return {
        "backend": LLM_BACKEND,
        "ollama_url": OLLAMA_URL,
        "models": models_status,
        "routing_strategy": {
            "simple": "small",
            "medium": "medium",
            "complex": "large",
            "critical": "expert"
        }
    }

@app.get("/stats")
async def get_stats():
    """Get routing statistics"""
    return {
        "total_requests": router.requests_count,
        "total_duration_seconds": round(router.total_duration, 2),
        "avg_duration_per_request": round(
            router.total_duration / max(router.requests_count, 1), 2
        ),
        "backend": LLM_BACKEND
    }

@app.get("/health")
async def health():
    """Health check"""
    # Check Ollama connection
    try:
        async with httpx.AsyncClient(timeout=2.0) as client:
            response = await client.get(f"{OLLAMA_URL}/api/tags")
            ollama_status = "connected" if response.status_code == 200 else "unreachable"
    except:
        ollama_status = "unreachable"
    
    return {
        "status": "healthy",
        "backend": LLM_BACKEND,
        "ollama": ollama_status,
        "ollama_url": OLLAMA_URL,
        "models_configured": len(MODELS)
    }

@app.get("/metrics")
async def metrics():
    """Prometheus metrics endpoint"""
    return generate_latest()

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8080)
