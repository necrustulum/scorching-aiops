#!/usr/bin/env bash
# =============================================================================
# Автоматическая настройка Podman rootless для Kind
# Решает проблему: "Delegate=yes" error
# =============================================================================

set -euo pipefail

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
MAGENTA='\033[0;35m'
NC='\033[0m'

log_info() { echo -e "${GREEN}[✓]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[!]${NC} $1"; }
log_error() { echo -e "${RED}[✗]${NC} $1"; }
log_step() { echo -e "${BLUE}[→]${NC} $1"; }

# =============================================================================
# MAIN
# =============================================================================

main() {
    clear
    
    echo -e "${MAGENTA}"
    echo "╔════════════════════════════════════════════════════════════════╗"
    echo "║                                                                ║"
    echo "║         Podman + Kind Rootless Setup - Auto Fix               ║"
    echo "║                                                                ║"
    echo "║  Исправляет проблему: Delegate=yes error                      ║"
    echo "║  Делегирует CPU controller для Podman rootless                ║"
    echo "║                                                                ║"
    echo "╚════════════════════════════════════════════════════════════════╝"
    echo -e "${NC}"
    echo ""
    
    # Check if running as root
    if [ "$EUID" -eq 0 ]; then
        log_error "НЕ запускай этот скрипт под root!"
        log_info "Запусти как обычный пользователь:"
        echo "  ./fix-podman-kind.sh"
        exit 1
    fi
    
    log_info "Пользователь: $USER (uid: $(id -u))"
    echo ""
    
    # Step 1: Check current state
    log_step "[1/6] Проверяю текущее состояние..."
    
    if command -v podman &>/dev/null; then
        log_info "Podman установлен: $(podman --version)"
        
        # Check current cgroup controllers
        local current_controllers
        current_controllers=$(podman info --format '{{.Host.CgroupControllers}}' 2>/dev/null || echo "[]")
        echo "Текущие cgroup controllers: $current_controllers"
        
        if echo "$current_controllers" | grep -q "cpu"; then
            log_warn "CPU controller уже доступен! Фикс может не потребоваться."
            echo ""
            read -p "Продолжить всё равно? [y/N]: " -n 1 -r
            echo ""
            if [[ ! $REPLY =~ ^[Yy]$ ]]; then
                log_info "Отменено"
                exit 0
            fi
        else
            log_warn "CPU controller НЕ доступен - требуется фикс!"
        fi
    else
        log_error "Podman не установлен!"
        exit 1
    fi
    
    echo ""
    
    # Step 2: Create delegate.conf
    log_step "[2/6] Создаю /etc/systemd/system/user@.service.d/delegate.conf..."
    
    if [ -f /etc/systemd/system/user@.service.d/delegate.conf ]; then
        log_warn "delegate.conf уже существует"
        echo "Текущее содержимое:"
        sudo cat /etc/systemd/system/user@.service.d/delegate.conf
        echo ""
        read -p "Перезаписать? [y/N]: " -n 1 -r
        echo ""
        if [[ ! $REPLY =~ ^[Yy]$ ]]; then
            log_info "Пропускаю создание delegate.conf"
        else
            create_delegate_conf
        fi
    else
        create_delegate_conf
    fi
    
    echo ""
    
    # Step 3: Reload systemd
    log_step "[3/6] Перезагружаю systemd..."
    sudo systemctl daemon-reload
    log_info "systemd перезагружен"
    echo ""
    
    # Step 4: Enable linger
    log_step "[4/6] Проверяю linger для $USER..."
    
    if loginctl show-user "$USER" 2>/dev/null | grep -q "Linger=yes"; then
        log_info "Linger уже включен"
    else
        log_warn "Linger не включен - включаю..."
        loginctl enable-linger "$USER"
        log_info "Linger включен"
    fi
    
    echo ""
    
    # Step 5: Check systemd version
    log_step "[5/6] Проверяю версию systemd..."
    
    local systemd_version
    systemd_version=$(systemctl --version | head -1 | awk '{print $2}')
    echo "Версия systemd: $systemd_version"
    
    if [ "$systemd_version" -ge 244 ]; then
        log_info "Версия systemd OK (требуется 244+)"
    else
        log_warn "Версия systemd старая! Рекомендуется 244+, у тебя: $systemd_version"
        log_info "Обнови systemd: sudo dnf/apt update && sudo dnf/apt upgrade systemd"
    fi
    
    echo ""
    
    # Step 6: Final instructions
    log_step "[6/6] Проверяю cgroup controllers..."
    
    local user_slice="/sys/fs/cgroup/user.slice/user-$(id -u).slice/user@$(id -u).service/cgroup.controllers"
    
    if [ -f "$user_slice" ]; then
        local available_controllers
        available_controllers=$(cat "$user_slice")
        echo "Доступные контроллеры: $available_controllers"
        
        if echo "$available_controllers" | grep -q "cpu"; then
            log_info "CPU controller доступен в user slice!"
            log_warn "Но Podman может ещё не видеть его"
        else
            log_warn "CPU controller НЕ доступен в user slice"
        fi
    fi
    
    echo ""
    echo -e "${CYAN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo -e "${YELLOW}⚠️  ВАЖНО: ТРЕБУЕТСЯ RELOGIN ИЛИ REBOOT!${NC}"
    echo -e "${CYAN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo ""
    log_warn "Изменения delegation применяются только при создании новой user session!"
    echo ""
    echo -e "${GREEN}Выбери ОДИН из вариантов:${NC}"
    echo ""
    echo -e "  ${YELLOW}1) RELOGIN${NC} (быстрее):"
    echo "     - Выйди из терминала"
    echo "     - Войди снова"
    echo "     - Проверь: podman info | grep -A 5 cgroupControllers"
    echo ""
    echo -e "  ${YELLOW}2) REBOOT${NC} (гарантированно):"
    echo "     - sudo reboot"
    echo "     - После загрузки проверь: podman info | grep -A 5 cgroupControllers"
    echo ""
    echo -e "${CYAN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo ""
    
    log_info "После relogin/reboot запусти проверку:"
    echo ""
    echo "  # Проверь что CPU появился:"
    echo "  podman info | grep -A 5 cgroupControllers"
    echo ""
    echo "  # Должно показать:"
    echo "  #   cgroupControllers:"
    echo "  #   - cpu        ← ✅"
    echo "  #   - cpuset"
    echo "  #   - io"
    echo "  #   - memory"
    echo "  #   - pids"
    echo ""
    
    log_info "Затем можно запускать:"
    echo "  ./deploy-all.sh"
    echo ""
    
    # Offer reboot
    echo ""
    read -p "Хочешь перезагрузиться сейчас? [y/N]: " -n 1 -r
    echo ""
    if [[ $REPLY =~ ^[Yy]$ ]]; then
        log_info "Перезагружаюсь через 5 секунд..."
        sleep 1
        echo "5..."
        sleep 1
        echo "4..."
        sleep 1
        echo "3..."
        sleep 1
        echo "2..."
        sleep 1
        echo "1..."
        sleep 1
        sudo reboot
    else
        log_info "Готово! Не забудь сделать relogin или reboot!"
    fi
}

create_delegate_conf() {
    sudo mkdir -p /etc/systemd/system/user@.service.d
    
    sudo tee /etc/systemd/system/user@.service.d/delegate.conf > /dev/null <<'EOF'
[Service]
Delegate=cpu cpuset io memory pids
EOF
    
    log_info "delegate.conf создан"
    log_info "Содержимое:"
    sudo cat /etc/systemd/system/user@.service.d/delegate.conf
}

main "$@"
