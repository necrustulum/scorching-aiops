"""
LangSmith Evaluation — реальная реализация по официальному паттерну:
https://docs.langchain.com/langsmith/evaluation-quickstart

"Running an evaluation in LangSmith requires three key components:
 - Dataset: A set of test inputs (and optionally, expected outputs)
 - Target function: The part of your application you want to test
 - Evaluators: Functions that score your target function's outputs"

Этот модуль создаёт датасет тестовых случаев для ключевой бизнес-логики
agentного цикла (выбор root cause по приоритету типов аномалий, детекция
сбоя парсера gemma4, прогресс-summary), оборачивает их в evaluate() с
кастомными evaluator-функциями.

ВАЖНО — честно: требует LANGSMITH_API_KEY и сетевой доступ к
api.smith.langchain.com. Без ключа client.create_dataset() упадёт с
403/network error (проверено: "Host not in allowlist"). Это нормальное
поведение SDK -- evaluate() локально без облачного аккаунта не работает,
в отличие от @traceable (который no-op без ключа). Запускать как:
    LANGSMITH_API_KEY=... python3 evaluation.py
"""
import json
import re
import sys

try:
    from langsmith import Client, evaluate
    LANGSMITH_AVAILABLE = True
except ImportError:
    LANGSMITH_AVAILABLE = False


# ── Target function: то, что мы тестируем ───────────────────────────────
# Берём реальную логику приоритизации root cause из microservices.py
# (см. _root_cause_rank в run_correlator) -- здесь воспроизведена как
# чистая функция без побочных эффектов, чтобы evaluate() мог её вызвать
# напрямую без поднятия Kafka/Neo4j.

ROOT_CAUSE_PRIORITY = ["OOM_KILL", "CrashLoopBackOff", "sys_enter_ioctl"]


def _root_cause_rank(alert: dict) -> int:
    evt = alert.get("event", "")
    if evt in ROOT_CAUSE_PRIORITY:
        return 0
    if alert.get("error") in ("ETIMEDOUT", "ECONNREFUSED"):
        return 1
    return 2


def pick_root_cause(inputs: dict) -> dict:
    """
    Target function -- принимает список алертов (как они приходят из Kafka
    в случайном порядке партиций), возвращает выбранный root cause service.
    Это та самая логика, которая раньше зависела от недетерминированного
    порядка Kafka (см. историю фиксов: "root=api-gateway" vs
    "root=payment-service" для одного и того же набора событий).
    """
    alerts = inputs["alerts"]
    sorted_alerts = sorted(alerts, key=_root_cause_rank)
    root = sorted_alerts[0]
    return {"root_service": root["process"], "root_event": root["event"]}


def detect_parser_crash(inputs: dict) -> dict:
    """
    Target function -- воспроизводит детектор сбоя парсера gemma4 из
    main_demo.py (_gen_inner: looks_like_truncated_call). Принимает
    накопленный текст ответа модели, возвращает признан ли он "сбоем
    парсера" (truncated tool call) или нормальным текстовым ответом.
    """
    text = inputs["llm_text"]
    final_tool_calls = inputs.get("final_tool_calls", [])
    looks_like_truncated_call = (
        not final_tool_calls and text
        and "call:" in text
        and text.count("{") > text.count("}")
    )
    return {"is_parser_crash": looks_like_truncated_call}


# ── Evaluators: функции, которые скорят выход target function ──────────
# Сигнатура (run, example) -- стандартная для LangSmith row-level evaluators
# https://docs.smith.langchain.com/reference/python/evaluation/langsmith.evaluation._runner.evaluate

def root_cause_correctness(run, example) -> dict:
    """Row-level evaluator: совпадает ли выбранный root_service с ожидаемым."""
    predicted = run.outputs.get("root_service")
    expected = example.outputs.get("root_service")
    return {"key": "root_cause_correct", "score": predicted == expected}


def parser_crash_detection_correctness(run, example) -> dict:
    """Row-level evaluator: совпадает ли детекция сбоя парсера с ожиданием."""
    predicted = run.outputs.get("is_parser_crash")
    expected = example.outputs.get("is_parser_crash")
    return {"key": "parser_crash_detection_correct", "score": predicted == expected}


# ── Dataset: тестовые случаи, основанные на РЕАЛЬНЫХ наблюдениях ────────
# Каждый кейс взят из реального прогона demo-e2e.sh (см. историю чата:
# два разных прогона с одинаковыми событиями, но разным порядком Kafka,
# давали разный root cause до фикса -- это тест-кейсы №1 и №2).

ROOT_CAUSE_EXAMPLES = [
    {
        # Прогон 14 июня: OOM_KILL пришёл первым из Kafka
        "inputs": {"alerts": [
            {"process": "payment-service", "event": "OOM_KILL", "memory_mb": 512, "limit_mb": 512},
            {"process": "api-gateway", "event": "sys_enter_connect", "error": "ETIMEDOUT"},
            {"process": "order-service", "event": "sys_enter_connect", "error": "ECONNREFUSED"},
        ]},
        "outputs": {"root_service": "payment-service"},
    },
    {
        # Прогон 17 июня: api-gateway пришёл первым из Kafka -- ДО фикса
        # это давало неправильный root_service=api-gateway. После фикса
        # порядок прихода больше не влияет на результат.
        "inputs": {"alerts": [
            {"process": "api-gateway", "event": "sys_enter_connect", "error": "ETIMEDOUT"},
            {"process": "payment-service", "event": "OOM_KILL", "memory_mb": 512, "limit_mb": 512},
            {"process": "order-service", "event": "sys_enter_connect", "error": "ECONNREFUSED"},
        ]},
        "outputs": {"root_service": "payment-service"},
    },
    {
        # Только сетевые ошибки, без явного первичного сбоя ресурса --
        # выбирается первый по списку (нет приоритетного типа события)
        "inputs": {"alerts": [
            {"process": "order-service", "event": "sys_enter_connect", "error": "ECONNREFUSED"},
            {"process": "api-gateway", "event": "sys_enter_connect", "error": "ETIMEDOUT"},
        ]},
        "outputs": {"root_service": "order-service"},
    },
]

PARSER_CRASH_EXAMPLES = [
    {
        # Реальный случай со скриншота: call:write_to_pod{content:<|"|>...
        # обрывается на середине Flask-файла -- незакрытая скобка
        "inputs": {
            "llm_text": 'call:write_to_pod{content:<|"|>from flask import Flask\\nimport psycopg2\\n...',
            "final_tool_calls": [],
        },
        "outputs": {"is_parser_crash": True},
    },
    {
        # Нормальный текстовый ответ без вызова инструмента (не сбой)
        "inputs": {
            "llm_text": "Я проверил кластер, postgres и nginx уже развёрнуты.",
            "final_tool_calls": [],
        },
        "outputs": {"is_parser_crash": False},
    },
    {
        # Корректный, полностью распарсенный tool call -- не считается сбоем
        "inputs": {
            "llm_text": "",
            "final_tool_calls": [{"function": {"name": "get_cluster_status", "arguments": {}}}],
        },
        "outputs": {"is_parser_crash": False},
    },
]


def run_evaluation():
    if not LANGSMITH_AVAILABLE:
        print("langsmith не установлен — pip install langsmith")
        sys.exit(1)

    client = Client()

    # --- Dataset 1: root cause priority logic ---
    ds1 = client.create_dataset(
        dataset_name="aiops-root-cause-priority",
        description=(
            "Тест-кейсы для приоритизации root cause по типу аномалии, "
            "а не по недетерминированному порядку доставки Kafka. "
            "Взяты из реальных прогонов demo-e2e.sh (14 и 17 июня 2026)."
        ),
    )
    client.create_examples(
        dataset_id=ds1.id,
        examples=[{"inputs": ex["inputs"], "outputs": ex["outputs"]} for ex in ROOT_CAUSE_EXAMPLES],
    )
    print(f"Создан датасет: {ds1.name} ({len(ROOT_CAUSE_EXAMPLES)} примеров)")

    results1 = evaluate(
        pick_root_cause,
        data="aiops-root-cause-priority",
        evaluators=[root_cause_correctness],
        experiment_prefix="root-cause-priority-eval",
        metadata={"version": "post-fix-2026-06-17"},
    )
    print(f"Эксперимент 1 завершён: {results1}")

    # --- Dataset 2: gemma4 parser-crash detection ---
    ds2 = client.create_dataset(
        dataset_name="aiops-parser-crash-detection",
        description=(
            "Тест-кейсы для детектора сбоя парсера gemma4 tool calls "
            "(truncated call: pattern из-за слишком длинного аргумента)."
        ),
    )
    client.create_examples(
        dataset_id=ds2.id,
        examples=[{"inputs": ex["inputs"], "outputs": ex["outputs"]} for ex in PARSER_CRASH_EXAMPLES],
    )
    print(f"Создан датасет: {ds2.name} ({len(PARSER_CRASH_EXAMPLES)} примеров)")

    results2 = evaluate(
        detect_parser_crash,
        data="aiops-parser-crash-detection",
        evaluators=[parser_crash_detection_correctness],
        experiment_prefix="parser-crash-detection-eval",
    )
    print(f"Эксперимент 2 завершён: {results2}")


if __name__ == "__main__":
    run_evaluation()
