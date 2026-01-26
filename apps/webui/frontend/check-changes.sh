#!/bin/bash
# check-changes.sh - Проверка изменений и полноты кода

echo "🔍 Проверка изменений в TypeScript файлах..."
echo "=============================================="

# Список файлов для проверки
FILES=(
  "hooks/useSSE.ts"
  "app/components/PredictiveAlert.tsx"
  "app/components/VllmRuntimeCard.tsx"
  "app/components/RCAGraph.tsx"
  "app/components/ResourceInspector.tsx"
  "app/aiops/audit/page.tsx"
  "app/aiops/evaluation/page.tsx"
  "app/aiops/incidents/[id]/page.tsx"
  "app/autonomous/page.tsx"
  "app/devinfra/page.tsx"
  "app/metrics/page.tsx"
  "app/settings/page.tsx"
  "components/AgentActions.tsx"
  "lib/api.ts"
)

# Создаем директорию для diff файлов
mkdir -p .code-review/diffs
mkdir -p .code-review/stats

# Функция подсчета строк
count_lines() {
  if [ -f "$1" ]; then
    wc -l < "$1" | xargs
  else
    echo "0"
  fi
}

# Функция подсчета функций/компонентов
count_functions() {
  if [ -f "$1" ]; then
    grep -c -E "(function|const.*=.*\(|export.*function)" "$1" || echo "0"
  else
    echo "0"
  fi
}

echo "📊 Создание diff и статистики..."
echo ""

# Сводная таблица
echo "| Файл | Старые строки | Новые строки | Изменение | Функции До | Функции После |" > .code-review/stats/summary.md
echo "|------|---------------|--------------|-----------|-----------|---------------|" >> .code-review/stats/summary.md

for FILE in "${FILES[@]}"; do
  FILENAME=$(basename "$FILE")
  DIFF_FILE=".code-review/diffs/${FILENAME}.diff"
  
  if git show HEAD:"$FILE" > /tmp/old_"$FILENAME" 2>/dev/null; then
    # Файл существует в Git
    OLD_LINES=$(count_lines "/tmp/old_$FILENAME")
    NEW_LINES=$(count_lines "$FILE")
    OLD_FUNCS=$(count_functions "/tmp/old_$FILENAME")
    NEW_FUNCS=$(count_functions "$FILE")
    
    DIFF=$((NEW_LINES - OLD_LINES))
    SIGN=""
    if [ $DIFF -gt 0 ]; then
      SIGN="+"
    fi
    
    # Создаем diff
    git diff HEAD -- "$FILE" > "$DIFF_FILE"
    
    echo "| $FILENAME | $OLD_LINES | $NEW_LINES | ${SIGN}${DIFF} | $OLD_FUNCS | $NEW_FUNCS |" >> .code-review/stats/summary.md
    
    echo "✓ $FILE: $OLD_LINES → $NEW_LINES строк (${SIGN}${DIFF})"
    rm /tmp/old_"$FILENAME"
  else
    # Новый файл
    NEW_LINES=$(count_lines "$FILE")
    NEW_FUNCS=$(count_functions "$FILE")
    
    echo "| $FILENAME | 0 | $NEW_LINES | +$NEW_LINES | 0 | $NEW_FUNCS |" >> .code-review/stats/summary.md
    echo "✓ $FILE: НОВЫЙ ФАЙЛ ($NEW_LINES строк)"
  fi
done

echo ""
echo "=============================================="
echo "✅ Проверка завершена!"
echo ""
echo "📁 Результаты сохранены в:"
echo "   - .code-review/diffs/     - детальные diff файлы"
echo "   - .code-review/stats/     - статистика изменений"
echo ""
echo "📊 Просмотр сводки:"
echo "   cat .code-review/stats/summary.md"
echo ""

# Подсчет общих метрик
TOTAL_OLD=$(awk -F'|' 'NR>2 {sum+=$3} END {print sum}' .code-review/stats/summary.md)
TOTAL_NEW=$(awk -F'|' 'NR>2 {sum+=$4} END {print sum}' .code-review/stats/summary.md)

echo "📈 Общая статистика:"
echo "   Всего строк ДО:    $TOTAL_OLD"
echo "   Всего строк ПОСЛЕ: $TOTAL_NEW"
echo "   Изменение:         $((TOTAL_NEW - TOTAL_OLD)) строк"
echo ""

# Проверка на ошибки TypeScript
echo "🔍 Проверка TypeScript..."
pnpm run type-check 2>&1 | tee .code-review/typecheck.log

echo ""
echo "🔍 Проверка ESLint..."
pnpm run lint 2>&1 | tee .code-review/lint.log

echo ""
echo "✅ Все проверки завершены!"
echo "📄 Логи сохранены в .code-review/"

