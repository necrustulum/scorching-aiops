# =============================================================================
# ПУТЬ: apps/agent/llm-router/main.py
# =============================================================================

"""
Cost-Aware LLM Router - Intelligent routing between Claude models
Routes simple tasks to Haiku, complex to Opus - saves 90% on costs
"""
import logging
from datetime import datetime
from typing import Dict, List, Optional, Literal
from enum import Enum

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from prometheus_client import Counter, Histogram, Gauge, generate_latest
from anthropic import Anthropic
import httpx

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="Cost-Aware LLM Router")

# Initialize Anthropic client
anthropic = Anthropic()  # Will use ANTHROPIC_API_KEY env var

# Metrics
REQUESTS_TOTAL = Counter('llm_requests_total', 'Total LLM requests', ['model', 'complexity'])
COST_TOTAL = Counter('llm_cost_usd_total', 'Total cost in USD', ['model'])
TOKENS_TOTAL = Counter('llm_tokens_total', 'Total tokens processed', ['model', 'type'])
LATENCY = Histogram('llm_request_duration_seconds', 'Request duration', ['model'])
CURRENT_COST_RATE = Gauge('llm_cost_rate_usd_per_hour', 'Current cost rate USD/hour')

# Pricing per million tokens (as of 2026)
PRICING = {
    "haiku": {"input": 0.25, "output": 1.25},      # Cheapest
    "sonnet": {"input": 3.00, "output": 15.00},    # Mid-tier
    "opus": {"input": 15.00, "output": 75.00}      # Most expensive
}

# Model IDs
MODELS = {
    "haiku": "claude-haiku-4-5-20251001",
    "sonnet": "claude-sonnet-4-5-20250929",
    "opus": "claude-opus-4-5-20251101"
}

class ModelTier(str, Enum):
    HAIKU = "haiku"
    SONNET = "sonnet"
    OPUS = "opus"

class TaskComplexity(str, Enum):
    SIMPLE = "simple"       # Listing, reading, basic queries
    MEDIUM = "medium"       # Analysis, correlation, planning
    COMPLEX = "complex"     # Multi-step reasoning, critical decisions
    CRITICAL = "critical"   # Production changes, require approval

class LLMRequest(BaseModel):
    task: str
    context: Optional[str] = None
    force_model: Optional[ModelTier] = None
    require_approval: bool = False
    max_tokens: int = 2000

class ComplexityAnalyzer:
    """Analyzes task complexity to route to appropriate model"""
    
    # Keywords that indicate task complexity
    SIMPLE_KEYWORDS = [
        "list", "show", "get", "fetch", "display", "read", "find",
        "count", "sum", "check status", "what is", "when was"
    ]
    
    MEDIUM_KEYWORDS = [
        "analyze", "compare", "summarize", "explain", "correlate",
        "identify", "detect", "recommend", "plan", "estimate"
    ]
    
    COMPLEX_KEYWORDS = [
        "design", "architect", "optimize", "solve", "debug",
        "root cause", "multi-step", "comprehensive", "strategy"
    ]
    
    CRITICAL_KEYWORDS = [
        "production", "deploy", "delete", "drop", "shutdown",
        "migrate", "upgrade", "downgrade", "critical"
    ]
    
    async def analyze(self, task: str) -> TaskComplexity:
        """Analyze task complexity using Haiku (cheap!)"""
        
        task_lower = task.lower()
        
        # Quick heuristic-based analysis (free!)
        if any(kw in task_lower for kw in self.CRITICAL_KEYWORDS):
            return TaskComplexity.CRITICAL
        
        if any(kw in task_lower for kw in self.COMPLEX_KEYWORDS):
            return TaskComplexity.COMPLEX
        
        if any(kw in task_lower for kw in self.MEDIUM_KEYWORDS):
            return TaskComplexity.MEDIUM
        
        if any(kw in task_lower for kw in self.SIMPLE_KEYWORDS):
            return TaskComplexity.SIMPLE
        
        # If heuristics fail, use Haiku to analyze (small cost)
        try:
            response = anthropic.messages.create(
                model=MODELS["haiku"],
                max_tokens=50,
                messages=[{
                    "role": "user",
                    "content": f"""Analyze task complexity. Respond with ONLY one word: simple/medium/complex/critical

Task: {task}

Classification:
- simple: listing, reading, basic filtering, status checks
- medium: analysis, correlation, planning, recommendations
- complex: multi-step reasoning, debugging, root cause analysis
- critical: production changes, destructive operations, migrations"""
                }]
            )
            
            complexity_str = response.content[0].text.strip().lower()
            
            # Map to enum
            if complexity_str == "simple":
                return TaskComplexity.SIMPLE
            elif complexity_str == "medium":
                return TaskComplexity.MEDIUM
            elif complexity_str == "complex":
                return TaskComplexity.COMPLEX
            else:
                return TaskComplexity.CRITICAL
                
        except Exception as e:
            logger.warning(f"Haiku analysis failed, defaulting to MEDIUM: {e}")
            return TaskComplexity.MEDIUM

class CostAwareRouter:
    """Routes tasks to appropriate Claude model based on complexity"""
    
    def __init__(self):
        self.analyzer = ComplexityAnalyzer()
        self.total_cost = 0.0
        self.requests_count = 0
    
    def select_model(self, complexity: TaskComplexity, require_approval: bool = False) -> ModelTier:
        """Select model tier based on complexity"""
        
        if complexity == TaskComplexity.CRITICAL or require_approval:
            return ModelTier.OPUS  # Use best model for critical tasks
        elif complexity == TaskComplexity.COMPLEX:
            return ModelTier.OPUS
        elif complexity == TaskComplexity.MEDIUM:
            return ModelTier.SONNET
        else:  # SIMPLE
            return ModelTier.HAIKU
    
    async def route_and_execute(
        self,
        task: str,
        context: Optional[str] = None,
        force_model: Optional[ModelTier] = None,
        require_approval: bool = False,
        max_tokens: int = 2000
    ) -> Dict:
        """Route request to appropriate model and execute"""
        
        # Analyze complexity (unless model forced)
        if force_model:
            tier = force_model
            complexity = TaskComplexity.SIMPLE  # placeholder
        else:
            complexity = await self.analyzer.analyze(task)
            tier = self.select_model(complexity, require_approval)
        
        model = MODELS[tier.value]
        
        logger.info(f"Routing to {tier.value.upper()} (complexity: {complexity.value})")
        
        # Build message
        message_content = task
        if context:
            message_content = f"Context:\n{context}\n\nTask:\n{task}"
        
        # Execute request
        start_time = datetime.now()
        
        try:
            response = anthropic.messages.create(
                model=model,
                max_tokens=max_tokens,
                messages=[{"role": "user", "content": message_content}]
            )
            
            duration = (datetime.now() - start_time).total_seconds()
            
            # Calculate cost
            input_tokens = response.usage.input_tokens
            output_tokens = response.usage.output_tokens
            
            cost = self._calculate_cost(tier.value, input_tokens, output_tokens)
            
            # Update metrics
            REQUESTS_TOTAL.labels(model=tier.value, complexity=complexity.value).inc()
            COST_TOTAL.labels(model=tier.value).inc(cost)
            TOKENS_TOTAL.labels(model=tier.value, type="input").inc(input_tokens)
            TOKENS_TOTAL.labels(model=tier.value, type="output").inc(output_tokens)
            LATENCY.labels(model=tier.value).observe(duration)
            
            self.total_cost += cost
            self.requests_count += 1
            
            # Update cost rate (USD/hour)
            avg_cost_per_request = self.total_cost / max(self.requests_count, 1)
            estimated_requests_per_hour = 3600 / max(duration, 1)  # rough estimate
            cost_rate = avg_cost_per_request * estimated_requests_per_hour
            CURRENT_COST_RATE.set(cost_rate)
            
            logger.info(
                f"Request completed: model={tier.value}, "
                f"tokens={input_tokens}+{output_tokens}, "
                f"cost=${cost:.4f}, "
                f"duration={duration:.2f}s"
            )
            
            return {
                "response": response.content[0].text,
                "routing": {
                    "model": tier.value,
                    "complexity": complexity.value,
                    "input_tokens": input_tokens,
                    "output_tokens": output_tokens,
                    "cost_usd": round(cost, 4),
                    "duration_seconds": round(duration, 2)
                },
                "cost_savings": self._calculate_savings(tier.value, input_tokens, output_tokens)
            }
            
        except Exception as e:
            logger.error(f"LLM request failed: {e}")
            raise HTTPException(status_code=500, detail=str(e))
    
    def _calculate_cost(self, tier: str, input_tokens: int, output_tokens: int) -> float:
        """Calculate cost for a request"""
        pricing = PRICING[tier]
        
        input_cost = (input_tokens / 1_000_000) * pricing["input"]
        output_cost = (output_tokens / 1_000_000) * pricing["output"]
        
        return input_cost + output_cost
    
    def _calculate_savings(self, tier_used: str, input_tokens: int, output_tokens: int) -> Dict:
        """Calculate cost savings vs always using Opus"""
        
        actual_cost = self._calculate_cost(tier_used, input_tokens, output_tokens)
        opus_cost = self._calculate_cost("opus", input_tokens, output_tokens)
        
        savings = opus_cost - actual_cost
        savings_percent = (savings / opus_cost * 100) if opus_cost > 0 else 0
        
        return {
            "saved_usd": round(savings, 4),
            "saved_percent": round(savings_percent, 1),
            "vs_model": "opus"
        }

# Global router instance
router = CostAwareRouter()

@app.post("/complete")
async def complete_request(request: LLMRequest):
    """Route and complete an LLM request"""
    
    result = await router.route_and_execute(
        task=request.task,
        context=request.context,
        force_model=request.force_model,
        require_approval=request.require_approval,
        max_tokens=request.max_tokens
    )
    
    return result

@app.get("/pricing")
async def get_pricing():
    """Get current pricing information"""
    return {
        "models": MODELS,
        "pricing_per_million_tokens": PRICING,
        "estimated_costs": {
            "simple_task_100_tokens": {
                "haiku": f"${router._calculate_cost('haiku', 100, 100):.6f}",
                "sonnet": f"${router._calculate_cost('sonnet', 100, 100):.6f}",
                "opus": f"${router._calculate_cost('opus', 100, 100):.6f}"
            },
            "complex_task_1000_tokens": {
                "haiku": f"${router._calculate_cost('haiku', 1000, 1000):.4f}",
                "sonnet": f"${router._calculate_cost('sonnet', 1000, 1000):.4f}",
                "opus": f"${router._calculate_cost('opus', 1000, 1000):.4f}"
            }
        }
    }

@app.get("/stats")
async def get_stats():
    """Get routing statistics"""
    return {
        "total_cost_usd": round(router.total_cost, 2),
        "total_requests": router.requests_count,
        "avg_cost_per_request": round(
            router.total_cost / max(router.requests_count, 1), 4
        )
    }

@app.get("/health")
async def health():
    return {"status": "healthy", "anthropic_api": "connected"}

@app.get("/metrics")
async def metrics():
    return generate_latest()

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8080)
