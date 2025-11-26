FROM python:3.11-slim

ENV PYTHONUNBUFFERED=1
WORKDIR /app

# Устанавливаем зависимости
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Копируем весь backend-код, а не только main.py
COPY . .

EXPOSE 8000

# Запускаем FastAPI-приложение из main.py
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
