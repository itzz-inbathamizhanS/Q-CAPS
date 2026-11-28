"""The recommendation engine (docs/architecture/RECOMMENDATIONS.md). One engine, three tiers, always explained.

1. Gap tier: skill-matrix rows with a gap (critical, high, medium) or an unassessed requirement, ordered by gap class,
   then the risk score R of the driving finding (risk/score.py; Unknown after every scored finding), then its
   severity, then competency. Each is turned into a concrete next step (take a
   module quiz to get assessed, study a module, or do a practical) on a module whose prerequisites the learner has.
2. Assessment tier: when no finding creates a gap, the learner's own graded answers (diagnostic and module quizzes).
   A module quiz the learner failed comes first (study that module again), then competencies whose share of correct
   answers is below WEAK_SHARE, weakest first, each sent to the open module that teaches it.
3. Score tier (recommendation_scores.py): when no finding creates a gap, quiz-topic scores and scanner context;
   unattempted topics are their own tier, never a stand-in score.
4. No evidence: nothing has been assessed or scanned, so no gap can be identified.

Every recommendation carries `reasons`: structured factors that produced it, rendered by the UI as "Why this?".
"""
from collections import defaultdict
from typing import Dict, List, Optional

from sqlalchemy.orm import Session

import models
from activities import catalogue
from competency import capability, skill_matrix
from models import QuizScore, ScannerLog
from risk import service as risk_service

# Evidence-driven fallback; also re-exported so existing imports keep working.
from recommendation_scores import get_recommendation_from_scores, get_score_based_recommendation  # noqa: F401

MAX_RECOMMENDATIONS = 5
GAP_PRIORITY = {"critical": "Critical", "high": "High", "medium": "Moderate", "unassessed": "Unassessed"}
DEPTHS_FOR_LEVEL = {"Developing": ("Aware", "Explain"), "Proficient": ("Apply",), "Advanced": ("Analyse",)}
WEAK_SHARE = 0.7  # below this share of correct answers a competency is treated as a weakness
LEVEL_RANK = {"Unknown": 0, "Beginner": 1, "Developing": 2, "Proficient": 3, "Advanced": 4}


def _scanner_risk(severity: float) -> str:
    return "High" if severity >= 0.8 else ("Medium" if severity >= 0.5 else "Info")


class _Catalogue:
    """Which course modules teach which competency, from the tagged quiz items of each module (diagnostics
    excluded), plus module order and prerequisites."""

    def __init__(self, db: Session):
        diagnostic = {m for (m,) in db.query(models.QuizModule.module_id).filter(models.QuizModule.kind == "diagnostic")}
        self.items: Dict[str, Dict[str, Dict[str, int]]] = defaultdict(lambda: defaultdict(lambda: defaultdict(int)))
        for module_id, code, depth in db.query(models.QuizItem.module_id, models.QuizItem.competency_id, models.QuizItem.depth) \
                .filter(models.QuizItem.competency_id.isnot(None), models.QuizItem.active.is_(True)):
            if module_id not in diagnostic:
                self.items[code][module_id][depth] += 1
        self.modules = {m.slug: m for m in db.query(models.CourseModule).all()}
        tracks = {t.id: t.sort_order for t in db.query(models.CourseTrack).all()}
        self.order = {slug: (tracks.get(m.track_id, 0), m.sort_order, slug) for slug, m in self.modules.items()}

    def teaching_module(self, code: str, depths: tuple) -> Optional[tuple]:
        """(module slug, items at the needed depths, all tagged items) of the module that teaches `code` best."""
        candidates = []
        for module_id, by_depth in self.items.get(code, {}).items():
            if module_id not in self.modules:
                continue
            at_depth = sum(n for d, n in by_depth.items() if d in depths)
            candidates.append((-at_depth, -sum(by_depth.values()), self.order[module_id], module_id, at_depth, sum(by_depth.values())))
        if not candidates:
            return None
        best = min(candidates)
        return best[3], best[4], best[5]

    def first_unmet_prerequisite(self, slug: str, passed: set, seen: Optional[set] = None) -> Optional[str]:
        """The earliest prerequisite (followed recursively) the learner has not passed, or None if the module is open."""
        seen = seen or set()
        module = self.modules.get(slug)
        for prereq in sorted(module.prerequisites or [], key=lambda s: self.order.get(s, (0, 0, s))) if module else []:
            if prereq in passed or prereq in seen:
                continue
            seen.add(prereq)
            deeper = self.first_unmet_prerequisite(prereq, passed, seen)
            return deeper or prereq
        return None


def _practical_for(code: str) -> Optional[dict]:
    """A lab or mission tagged with the competency at Apply depth or deeper (needed for Proficient)."""
    data = catalogue._load()
    for kind, entries, key in (("lab", data["labs"], "id"), ("mission", data["missions"], "mission_id")):
        for entry in sorted(entries.values(), key=lambda e: e[key]):
            for c in entry.get("competencies") or []:
                if c["id"] == code and c["depth"] in ("Apply", "Analyse"):
                    return {"kind": kind, "id": entry[key], "title": entry.get("title"), "depth": c["depth"],
                            "module_id": entry.get("module_id") or entry.get("linked_module_id")}
    return None


def _gap_recommendations(db: Session, user_id: int, matrix: dict) -> List[dict]:
    rows = [r for r in matrix["rows"] if r["gap_class"] in GAP_PRIORITY]
    # driving_findings is already ordered by R, then severity, so the first one is the row's most urgent finding.
    rows.sort(key=lambda r: (list(GAP_PRIORITY).index(r["gap_class"]),
                             risk_service.order_key(r["driving_findings"][0]["risk_score"] if r["driving_findings"] else None),
                             -max((f["severity"] for f in r["driving_findings"]), default=0), r["competency_code"]))
    if not rows:
        return []
    cat = _Catalogue(db)
    passed = {m for (m,) in db.query(models.QuizAttempt.module_id).filter(
        models.QuizAttempt.user_id == user_id, models.QuizAttempt.passed.is_(True), models.QuizAttempt.status == "graded")}
    map_status = {"type": "model_status", "requirement_map_version": matrix["requirement_map_version"],
                  "requirement_map_status": matrix["requirement_map_status"], "levels_status": matrix["levels_status"]}

    out: Dict[str, dict] = {}
    for row in rows:
        code, required, demonstrated = row["competency_code"], row["required_level"], row["demonstrated_level"]
        top = row["driving_findings"][0]
        reasons = [{
            "type": "gap" if row["gap_class"] != "unassessed" else "unassessed",
            "competency": code, "competency_name": row["competency_name"], "required": required,
            "demonstrated": demonstrated, "gap_class": row["gap_class"],
            "finding_id": top["finding_id"], "finding_title": top["title"] or top["finding_type"],
            "finding_severity": top["severity"], "finding_risk_score": top["risk_score"],
            "requirement_id": top["requirement_id"],
            "other_findings": len(row["driving_findings"]) - 1,
        }]
        action, practical = None, None
        if row["gap_class"] == "unassessed":
            # No level yet: establish one before choosing training. The module with the most tagged items at any
            # depth gets the learner past the min_items_for_known threshold fastest.
            action = "assess"
            depths = ("Aware", "Explain", "Apply", "Analyse")
        elif required in ("Proficient", "Advanced") and LEVEL_RANK[demonstrated] >= LEVEL_RANK["Developing"]:
            # Knowledge is at Developing; Proficient also needs Apply items and a passed practical.
            action = "practice"
            depths = DEPTHS_FOR_LEVEL[required]
            practical = _practical_for(code)
        else:
            action = "learn"
            depths = DEPTHS_FOR_LEVEL.get(_next_level(demonstrated), ("Aware", "Explain"))
        teaching = cat.teaching_module(code, depths)
        if teaching is None and practical is None:
            reasons.append({"type": "no_content", "competency": code,
                            "detail": "No module or practical is tagged with this competency yet."})
            target, module_id = None, None
        else:
            module_id = (practical or {}).get("module_id") if practical and not teaching else teaching[0]
            if teaching:
                reasons.append({"type": "teaches", "module_id": teaching[0], "competency": code,
                                "items_at_depth": teaching[1], "tagged_items": teaching[2], "depths": list(depths)})
            if practical:
                reasons.append({"type": "practical", "competency": code, **practical})
            blocker = cat.first_unmet_prerequisite(module_id, passed) if module_id else None
            if blocker:
                reasons.append({"type": "prerequisite", "module_id": blocker, "unlocks": module_id})
                module_id, action, practical = blocker, "learn", None
            target = module_id
        reasons.append(map_status)

        key = target or f"none:{code}"
        if key in out:
            out[key]["reasons"].extend(r for r in reasons if r["type"] != "model_status")
            out[key]["competencies"].append(code)
            continue
        module = cat.modules.get(target) if target else None
        out[key] = {
            "module_id": target,
            "title": module.title if module else None,
            "code": module.code if module else None,
            "action": action if target else "none",
            "practical": practical,
            "competencies": [code],
            "priority": GAP_PRIORITY[row["gap_class"]],
            "scanner_risk": _scanner_risk(top["severity"]),
            "topic": module.recommendation_topic if module else None,
            "reasons": reasons,
        }
        if len(out) >= MAX_RECOMMENDATIONS:
            break
    return list(out.values())


def _assessment_recommendations(db: Session, user_id: int) -> List[dict]:
    """Recommendations from the learner's own graded quiz answers, used when no finding creates a gap."""
    attempts = db.query(models.QuizAttempt).filter(
        models.QuizAttempt.user_id == user_id, models.QuizAttempt.status == "graded").all()
    if not attempts:
        return []
    cat = _Catalogue(db)
    diagnostic = {m for (m,) in db.query(models.QuizModule.module_id).filter(models.QuizModule.kind == "diagnostic")}
    passed = {a.module_id for a in attempts if a.passed and a.module_id not in diagnostic}
    out: Dict[str, dict] = {}

    def add(target: str, action: str, priority: str, reasons: List[dict], competency: Optional[str] = None) -> None:
        blocker = cat.first_unmet_prerequisite(target, passed)
        if blocker:
            locked = cat.modules.get(target)
            reasons.append({"type": "prerequisite", "module_id": blocker, "unlocks": target,
                            "unlocks_title": f"{locked.code} {locked.title}" if locked else target})
            target, action = blocker, "learn"
        if target in out:
            out[target]["reasons"].extend(r for r in reasons if r not in out[target]["reasons"])
            if competency and competency not in out[target]["competencies"]:
                out[target]["competencies"].append(competency)
            return
        module = cat.modules.get(target)
        out[target] = {
            "module_id": target, "title": module.title if module else None, "code": module.code if module else None,
            "action": action, "practical": None, "competencies": [competency] if competency else [],
            "priority": priority, "scanner_risk": None,
            "topic": module.recommendation_topic if module else None, "reasons": reasons,
        }

    # 1. Module quizzes failed on the latest attempt and never passed: review that module.
    latest: Dict[str, models.QuizAttempt] = {}
    for a in attempts:
        if a.module_id in diagnostic or a.module_id not in cat.modules:
            continue
        prev = latest.get(a.module_id)
        if prev is None or (a.graded_at or a.issued_at) > (prev.graded_at or prev.issued_at):
            latest[a.module_id] = a
    failed = sorted((a for a in latest.values() if not a.passed and a.module_id not in passed),
                    key=lambda a: (a.score_percent or 0, cat.order[a.module_id]))
    for a in failed:
        score = a.score_percent or 0
        add(a.module_id, "learn", "Critical" if score < 40 else "High", [{
            "type": "module_quiz", "module_id": a.module_id, "score": score,
            "correct": a.correct_answers, "total": a.total_questions, "passing_score": a.passing_score_percent,
        }])

    # 2. Weak competencies across every graded answer (diagnostic included), weakest first.
    names = {c.code: c.name for c in db.query(models.Competency)}
    evidence = capability.gather_evidence(db, user_id)
    weak = []
    for code, ev in evidence.items():
        answers = list(ev.items.values())
        if not answers:
            continue
        correct = sum(1 for _, ok, *_ in answers if ok)
        share = correct / len(answers)
        if share < WEAK_SHARE:
            weak.append((share, -len(answers), code, correct, len(answers)))
    for share, _, code, correct, total in sorted(weak):
        teaching = cat.teaching_module(code, ("Aware", "Explain"))
        if teaching is None:
            continue
        add(teaching[0], "learn", "Critical" if share < 0.4 else "High", [
            {"type": "weak_competency", "competency": code, "competency_name": names.get(code, code),
             "correct": correct, "total": total, "share": round(share, 2)},
            {"type": "teaches", "module_id": teaching[0], "competency": code,
             "items_at_depth": teaching[1], "tagged_items": teaching[2], "depths": ["Aware", "Explain"]},
        ], code)
    recs = list(out.values())
    # A module quiz the learner took and failed is the most direct evidence, so it leads; then by priority and order.
    recs.sort(key=lambda r: (not any(x["type"] == "module_quiz" for x in r["reasons"]),
                             ["Critical", "High"].index(r["priority"]), cat.order.get(r["module_id"], (99, 0, ""))))
    return recs[:MAX_RECOMMENDATIONS]


def explain_assessment(rec: dict) -> str:
    """One readable sentence for an assessment-tier recommendation."""
    title = f"{rec['code']} {rec['title']}" if rec.get("code") else rec["module_id"]
    quiz = next((r for r in rec["reasons"] if r["type"] == "module_quiz"), None)
    weak = [r for r in rec["reasons"] if r["type"] == "weak_competency"]
    prereq = next((r for r in rec["reasons"] if r["type"] == "prerequisite"), None)
    if quiz:
        text = (f"Recommended because you scored {round(quiz['score'])}% on the {title} quiz "
                f"(pass mark {quiz['passing_score']}%)")
    elif weak:
        w = weak[0]
        text = (f"Recommended because you answered {w['correct']} of {w['total']} questions on "
                f"{w['competency']} ({w['competency_name']}) correctly")
    else:
        text = f"Recommended next: {title}"
    if prereq and not quiz:
        text += f"; {title} comes first because it is a prerequisite of {prereq.get('unlocks_title', prereq['unlocks'])}"
    return text + "."


def _next_level(level: str) -> str:
    return {"Unknown": "Developing", "Beginner": "Developing", "Developing": "Proficient"}.get(level, "Advanced")


def explain(rec: dict) -> str:
    """One readable sentence from the structured reasons, for the legacy `reason` field."""
    gap = next(r for r in rec["reasons"] if r["type"] in ("gap", "unassessed"))
    finding = f"open finding \"{gap['finding_title']}\""
    if gap["type"] == "unassessed":
        text = (f"Recommended because {finding} needs {gap['competency']} ({gap['competency_name']}) at {gap['required']} "
                f"and you have not been assessed on it yet")
    else:
        text = (f"Recommended because {finding} needs {gap['competency']} ({gap['competency_name']}) at {gap['required']} "
                f"and your demonstrated level is {gap['demonstrated']}")
    prereq = next((r for r in rec["reasons"] if r["type"] == "prerequisite"), None)
    if prereq:
        text += f"; {prereq['module_id']} comes first because it is a prerequisite of {prereq['unlocks']}"
    elif rec["action"] == "practice" and rec["practical"]:
        text += f"; a passed practical ({rec['practical']['title']}) is needed for Proficient"
    return text + "."


def get_user_recommendation(db: Session, user_id: int, scanner_findings: list | None = None) -> dict:
    user = db.get(models.User, user_id)
    matrix = skill_matrix.build(db, user) if user else {"rows": []}
    recs = _gap_recommendations(db, user_id, matrix) if user else []
    actionable = [r for r in recs if r["module_id"]]
    if actionable:
        top = actionable[0]
        return {
            "course_id": top["module_id"],
            "title": top["title"],
            "topic": top["topic"],
            "priority": top["priority"],
            "reason": explain(top),
            "quiz_score": None,
            "scanner_risk": top["scanner_risk"],
            "status": "recommendation",
            "engine": "gap",
            "reasons": top["reasons"],
            "recommendations": recs,
            "graph_paths": [],
        }

    assessed = _assessment_recommendations(db, user_id) if user else []
    if assessed:
        top = assessed[0]
        return {
            "course_id": top["module_id"], "title": top["title"], "topic": top["topic"],
            "priority": top["priority"], "reason": explain_assessment(top),
            "quiz_score": next((r["score"] for r in top["reasons"] if r["type"] == "module_quiz"), None),
            "scanner_risk": None, "status": "recommendation", "engine": "assessment",
            "reasons": top["reasons"], "recommendations": assessed + recs, "graph_paths": [],
        }

    has_evidence = (
        db.query(models.QuizAttempt.id).filter(models.QuizAttempt.user_id == user_id,
                                               models.QuizAttempt.status == "graded").first() is not None
        or db.query(QuizScore.id).filter(QuizScore.user_id == user_id).first() is not None
        or db.query(ScannerLog.id).filter(ScannerLog.user_id == user_id).first() is not None
    )
    if not has_evidence:
        return {
            "course_id": None, "title": None, "topic": None, "priority": "Unknown",
            "reason": "No assessment or scan evidence yet, so no skill gap can be identified.",
            "quiz_score": None, "scanner_risk": None, "status": "no_evidence", "engine": "none",
            "reasons": [{"type": "no_evidence"}], "recommendations": recs, "graph_paths": [],
        }
    fallback = get_score_based_recommendation(db, user_id, scanner_findings)
    fallback.update(engine="score", recommendations=recs, graph_paths=[])
    return fallback
