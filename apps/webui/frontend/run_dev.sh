#!/bin/bash
export USE_MOCK_DATA=true
export NEO4J_URI=bolt://mock:7687
export CLICKHOUSE_HTTP_URL=http://mock:8123
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
