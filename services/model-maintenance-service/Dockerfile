FROM python:3.11-slim

WORKDIR /app

RUN pip install --no-cache-dir \
    fastapi==0.115.0 \
    uvicorn[standard]==0.32.0 \
    clickhouse-driver==0.2.9 \
    numpy==2.1.3 \
    scipy==1.14.1 \
    pydantic==2.9.0

COPY main.py /app/

EXPOSE 8081

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8081"]
