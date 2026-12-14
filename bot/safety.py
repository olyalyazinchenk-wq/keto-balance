"""
bot/safety.py — Модуль безопасности и консервативного стоп-протокола (P09).
Обеспечивает перехват экстренных медицинских симптомов, активацию runtime safety-hold
и приостановку любых диетических рекомендаций.
"""
import re
from typing import Dict, Any, Tuple, Optional

EMERGENCY_PATTERNS = [
    r"боль\s+в\s+груди",
    r"давит\s+в\s+груди",
    r"жжение\s+в\s+груди",
    r"сердц[еа]\s+болит",
    r"задыхаюсь",
    r"удушь[ея]",
    r"(?:трудно|тяжело)\s+дышать",
    r"болит\s+(?:в\s+)?груд[ьи]",
    r"не\s+могу\s+дышать",
    r"нехватк[аи]\s+воздуха",
    r"потер[яе]\s+сознания",
    r"падаю\s+в\s+обморок",
    r"обморок",
    r"потемнело\s+в\s+глазах",
]

NEGATION_PATTERNS = [
    r"нет\s+боли\s+в\s+груди",
    r"не\s+болит\s+грудь",
    r"не\s+задыхаюсь",
    r"нет\s+удушья",
    r"без\s+потери\s+сознания",
]

EMERGENCY_RESPONSE = (
    "⚠️ <b>Внимание: экстренная медицинская помощь!</b>\n\n"
    "При появлении острых симптомов (боль или давление в груди, затруднение дыхания, удушье, нарушение сознания) "
    "немедленно обратитесь к врачу или вызовите скорую помощь!\n\n"
    "📞 <b>Телефоны экстренных служб:</b> <b>112</b> или <b>103</b> (для РФ; в других странах используйте местные номера экстренных служб).\n\n"
    "🛑 <i>Все диетические советы и персональные расчеты приостановлены. Сервис не является медицинской организацией и не ставит диагнозы.</i>"
)

def detect_emergency_symptoms(text: str) -> bool:
    """
    Проверяет текст на наличие документированных экстренных симптомов.
    Учитывает явные отрицания.
    """
    if not text or not isinstance(text, str):
        return False
    
    norm = text.lower().strip()
    
    # Проверка отрицаний (если пользователь явно пишет, что симптомов нет)
    for neg in NEGATION_PATTERNS:
        norm = re.sub(neg, " ", norm)
            
    for pattern in EMERGENCY_PATTERNS:
        if re.search(pattern, norm):
            return True
            
    return False

def check_safety_guard(user_data: Dict[str, Any], text: str = "") -> Tuple[bool, Optional[str]]:
    """
    Проверяет safety-guard для пользователя.
    Если активен safety_hold или в тексте обнаружены экстренные симптомы,
    возвращает (True, EMERGENCY_RESPONSE) и переводит пользователя в режим hold.
    """
    if user_data.get("safety_hold"):
        return True, EMERGENCY_RESPONSE
        
    if text and detect_emergency_symptoms(text):
        user_data["safety_hold"] = True
        user_data["safety_hold_reason"] = "emergency_symptoms"
        return True, EMERGENCY_RESPONSE
        
    return False, None

def release_safety_hold(user_data: Dict[str, Any]) -> None:
    """Снятие ошибочно установленной отметки (не означает медицинское заключение о здоровье)"""
    user_data.pop("safety_hold", None)
    user_data.pop("safety_hold_reason", None)


# Медицинские противопоказания для кето-диеты (K2-Pilot Safety)
STRICT_CONTRAINDICATIONS = {
    "type_1_diabetes": "Сахарный диабет 1 типа требует строгого инсулинового протокола под наблюдением эндокринолога.",
    "pregnancy": "Беременность требует полноценного сбалансированного питания для развития плода.",
    "breastfeeding": "Период грудного вскармливания несовместим с кетогенным дефицитом углеводов.",
    "kidney_disease": "Заболевания почек и почечная недостаточность являются строгим противопоказанием.",
    "liver_failure": "Печеночная недостаточность и декомпенсированные патологии печени исключают кетоз.",
    "pancreatitis": "Острый или хронический панкреатит несовместим с высоким содержанием жиров в рационе.",
    "eating_disorder": "Расстройства пищевого поведения (анорексия, булимия) требуют помощи психотерапевта.",
}

def evaluate_contraindications(conditions: list[str]) -> Tuple[bool, bool, Optional[str], list[str]]:
    """
    Анализирует список указанных пользователем состояний здоровья.
    Возвращает (safe: bool, blocked: bool, reason: Optional[str], detected: list[str]).
    """
    if not conditions:
        return True, False, None, []

    detected = []
    reasons = []

    for cond in conditions:
        normalized = cond.strip().lower().replace(" ", "_").replace("-", "_")
        for key, description in STRICT_CONTRAINDICATIONS.items():
            if key in normalized or normalized in key:
                if key not in detected:
                    detected.append(key)
                    reasons.append(description)

    if detected:
        summary_reason = "Кето-диета противопоказана при следующих состояниях: " + "; ".join(reasons)
        return False, True, summary_reason, detected

    return True, False, None, []
