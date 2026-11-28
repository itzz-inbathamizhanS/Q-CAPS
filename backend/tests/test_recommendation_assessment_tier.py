"""Assessment tier of recommendation.py: the learner's own graded answers drive recommendations when no finding does."""
import json

import pytest

import models
import seed_quizzes
from competency.seed import seed_competencies
from course_content.import_curriculum import DEFAULT_SOURCE, import_curriculum
from recommendation import get_user_recommendation

A1 = "track_a_a1_computing_foundations"


@pytest.fixture
def content(db):
    import_curriculum(db, DEFAULT_SOURCE)
    seed_quizzes.seed(db)
    seed_competencies(db)


def take(client, db, h, module_id):
    """Start a quiz and answer every question wrong (a wrong option chosen from the server's own key)."""
    attempt = client.post(f"/api/quizzes/{module_id}/attempts", headers=h).json()
    items = {i.id: i for i in db.query(models.QuizItem).filter_by(module_id=module_id)}
    answers = []
    for q in attempt["questions"]:
        item = items[q["item_id"]]
        right = json.loads(item.options_json)[item.correct_index]
        answers.append({"item_id": q["item_id"], "selected_position": next(i for i, o in enumerate(q["options"]) if o != right)})
    r = client.post(f"/api/quizzes/attempts/{attempt['attempt_id']}/submit", headers=h, json={"answers": answers})
    assert r.status_code == 200, r.text
    return r.json()


def test_a_weak_diagnostic_produces_an_explained_open_recommendation(client, db, content, learner):
    user, h = learner
    take(client, db, h, "DIAG-A")
    rec = get_user_recommendation(db, user.id)
    assert (rec["status"], rec["engine"]) == ("recommendation", "assessment")
    assert rec["course_id"] and rec["reasons"][0]["type"] == "weak_competency"
    assert rec["reason"].startswith("Recommended because you answered 0 of")
    # Every recommended module is open: no prerequisites, since nothing has been passed.
    modules = {m.slug: m for m in db.query(models.CourseModule)}
    for item in rec["recommendations"]:
        assert not modules[item["module_id"]].prerequisites, item["module_id"]


def test_a_failed_module_quiz_leads_and_is_not_attributed_to_another_course(client, db, content, learner):
    user, h = learner
    result = take(client, db, h, A1)
    assert result["passed"] is False
    rec = get_user_recommendation(db, user.id)
    assert rec["engine"] == "assessment" and rec["course_id"] == A1
    quiz = rec["reasons"][0]
    assert quiz["type"] == "module_quiz" and quiz["score"] == result["score_percent"]
    assert "A1 Computing Foundations quiz" in rec["reason"] and "Agility" not in rec["reason"]
    assert rec["quiz_score"] == result["score_percent"]


def test_no_graded_attempt_is_still_no_evidence(db, content, learner):
    user, _ = learner
    assert get_user_recommendation(db, user.id)["status"] == "no_evidence"


def test_the_endpoint_serves_the_assessment_tier(client, db, content, learner):
    user, h = learner
    take(client, db, h, "DIAG-A")
    body = client.get(f"/api/users/{user.id}/recommendation", headers=h).json()
    assert body["engine"] == "assessment" and body["recommendations"]
