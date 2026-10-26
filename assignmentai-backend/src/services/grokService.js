const axios = require('axios');

const GROK_API_URL = 'https://api.x.ai/v1/chat/completions';
const GROK_API_KEY = process.env.GROK_API_KEY;

async function compareVivaWithSubmission(vivaTranscript, writtenSubmissionText) {
  if (!GROK_API_KEY) {
    console.warn("GROK_API_KEY not found. Returning mock comparison.");
    return {
      integrity_score: 85,
      rationale: "Mock rationale: The student's spoken answers closely align with the written submission concepts."
    };
  }

  const prompt = `
You are an academic integrity AI assistant. 
Compare the student's written submission text with the live spoken transcript from their Viva examination.
Written Submission: "${writtenSubmissionText}"
Live Viva Transcript: "${vivaTranscript}"

Determine an integrity score from 0 to 100 based on how well the spoken answers demonstrate the knowledge shown in the written text. 
Return ONLY a JSON object with two keys:
"integrity_score" (number)
"rationale" (string, max 3 sentences)
  `;

  try {
    const response = await axios.post(
      GROK_API_URL,
      {
        messages: [
          { role: 'system', content: 'You are a helpful academic AI assistant that outputs only valid JSON.' },
          { role: 'user', content: prompt }
        ],
        model: 'grok-4.5',
        temperature: 0.1
      },
      {
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${GROK_API_KEY}`
        }
      }
    );

    let content = response.data.choices[0].message.content;
    // Strip markdown formatting if any
    content = content.replace(/```json/g, '').replace(/```/g, '').trim();
    return JSON.parse(content);
  } catch (err) {
    console.error("Grok API Error:", err.response?.data || err.message);
    throw new Error('Failed to run AI integrity comparison');
  }
}

/**
 * Dynamically generate the next question based on the conversation history.
 */
async function generateNextVivaQuestion(subject, topic, difficulty, currentDifficulty, lastAnswerQuality, transcriptMessages, currentQuestionCount, totalQuestions, assignmentContext = null) {
  if (!GROK_API_KEY) {
    return {
      evaluation_of_last_answer: "Mock evaluation (no API key).",
      answer_quality: 'unanswered',
      next_question: `Mock question ${currentQuestionCount + 1} about ${topic}.`,
      next_difficulty: currentDifficulty || difficulty || 'medium',
      should_end: currentQuestionCount >= totalQuestions
    };
  }

  // ── Compute adaptive difficulty ──────────────────────────────────────────────
  const LEVELS = ['easy', 'medium', 'hard'];
  const baseDifficulty = (currentDifficulty || difficulty || 'medium').toLowerCase();
  const baseIdx = LEVELS.indexOf(baseDifficulty) !== -1 ? LEVELS.indexOf(baseDifficulty) : 1;

  let nextIdx = baseIdx;
  if (lastAnswerQuality === 'incorrect' || lastAnswerQuality === 'unanswered') {
    nextIdx = Math.max(0, baseIdx - 1); // step DOWN
  } else if (lastAnswerQuality === 'correct') {
    nextIdx = Math.min(2, baseIdx + 1); // step UP
  }
  // 'partial' or null → stay same
  const effectiveDifficulty = LEVELS[nextIdx];

  const difficultyDescriptions = {
    easy:   'Definitional / conceptual — e.g. "What is X?" or "Define Y". Simple recall questions.',
    medium: 'Application — e.g. "How does X work?" or "Give an example of Y in context of the topic".',
    hard:   'Analysis / synthesis — e.g. "Why does X cause Y?" or "Compare X and Z. Justify your answer."'
  };

  const assignmentSection = assignmentContext
    ? `\nAssignment Title: ${assignmentContext.title}\nAssignment Instructions/Content:\n${assignmentContext.instructions || 'No explicit instructions provided.'}\n\nASSIGNMENT SCOPE RULE: Questions MUST come from the specific concepts, methods, or content described in the Assignment above. Use the assignment content as your question bank — only ask about things explicitly mentioned or directly derivable from it. NEVER ask something a student who has not read this assignment could answer.`
    : '';

  const prompt = `
You are a strict academic examiner conducting a viva (oral exam).
Subject: ${subject}
Topic: ${topic}
Base Difficulty: ${difficulty}
Current Effective Difficulty for the NEXT question: ${effectiveDifficulty}
Current Question Progress: ${currentQuestionCount} out of ${totalQuestions}${assignmentSection}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
TOPIC SCOPE RULES — MANDATORY
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
ALL questions MUST be directly about: Subject = "${subject}", Topic = "${topic}".
Do NOT ask about anything outside this exact subject and topic.
No tangential concepts. No broader subject area questions. No unrelated algorithms or theories.
${assignmentContext ? 'Questions must come only from the Assignment Content provided above.' : ''}
NEGATIVE CONSTRAINT: NEVER ask about general concepts unrelated to "${topic}" even if they belong to "${subject}".

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
ADAPTIVE DIFFICULTY RULES — MANDATORY
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
The NEXT question MUST match this difficulty level: ${effectiveDifficulty}
  easy   → ${difficultyDescriptions.easy}
  medium → ${difficultyDescriptions.medium}
  hard   → ${difficultyDescriptions.hard}

If the student's last answer was INCORRECT or UNANSWERED:
  → The next question MUST be easier (more foundational).
  → Ask a simpler version of the SAME concept — do NOT switch to a different topic.
  → For example, if they couldn't explain "how bubble sort works", ask "what does sorting mean?"

If the student's last answer was CORRECT:
  → The next question MUST be harder or a deeper follow-up on the same concept.

Conversation history so far:
${JSON.stringify(transcriptMessages, null, 2)}

Task:
1. Evaluate the student's last answer (if any) objectively.
   - State whether it was correct, partially correct, or incorrect/unanswered.
   - Do NOT give encouragement or be lenient to be polite.
2. Generate the NEXT question strictly following the topic scope and difficulty rules above.
   - Keep the question concise, spoken-friendly, and specific to "${topic}".
3. If Current Question Progress equals or exceeds Total Questions, set "should_end" to true and give a brief concluding remark instead of a question.

Return ONLY a JSON object with EXACTLY these keys:
"evaluation_of_last_answer" (string — brief objective assessment)
"answer_quality" (string — MUST be exactly one of: "correct", "partial", "incorrect", "unanswered")
"next_question" (string — the next question, MUST be about "${topic}" only)
"next_difficulty" (string — MUST be exactly one of: "easy", "medium", "hard" — the difficulty of the next_question)
"should_end" (boolean)
  `;

  try {
    const response = await axios.post(
      GROK_API_URL,
      {
        messages: [
          { role: 'system', content: `You are a strict AI examiner for Subject: "${subject}", Topic: "${topic}". You ONLY ask questions about this exact topic. You output ONLY valid JSON. You never ask off-topic questions.` },
          { role: 'user', content: prompt }
        ],
        model: 'grok-4.5',
        temperature: 0.3
      },
      {
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${GROK_API_KEY}`
        }
      }
    );
    let content = response.data.choices[0].message.content;
    content = content.replace(/```json/g, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(content);
    // Ensure next_difficulty is always present and valid
    if (!LEVELS.includes(parsed.next_difficulty)) {
      parsed.next_difficulty = effectiveDifficulty;
    }
    return parsed;
  } catch (err) {
    console.error("Grok AI Error (next-question):", err.response?.data || err.message);
    throw new Error('Failed to generate next question');
  }
}

/**
 * Generate a comprehensive final evaluation report for the entire viva session.
 */
async function evaluateVivaSession(subject, topic, difficulty, transcriptMessages, assignmentContext = null) {
  if (!GROK_API_KEY) {
    return {
      overall_score: 60,
      subject_knowledge_score: 60,
      communication_score: 55,
      confidence_score: 60,
      strengths: ["Attempted most questions."],
      weaknesses: ["Needs deeper detail on advanced topics."],
      topics_to_improve: ["Advanced concepts in " + topic],
      question_breakdown: [],
      ai_feedback: "Mock feedback since no API key is provided.",
      final_rating: "Average"
    };
  }

  const assignmentSection = assignmentContext 
    ? `\nAssignment Title: ${assignmentContext.title}\nAssignment Instructions/Content:\n${assignmentContext.instructions || 'No explicit instructions.'}\n\nCRITICAL INSTRUCTION: Evaluate the student based strictly on how accurately their verbal answers match the expected answers/concepts from the provided Assignment Content.`
    : '';

  const prompt = `
You are a strict academic examiner. The viva examination has concluded.
Subject: ${subject}
Topic: ${topic}
Difficulty Level: ${difficulty}${assignmentSection}

Conversation Transcript:
${JSON.stringify(transcriptMessages, null, 2)}

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
SCORING RULES — READ CAREFULLY BEFORE SCORING
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Per-Question Score Rubric (apply to EACH question individually):
  0–40   → Unanswered, completely wrong, or off-topic.
  41–60  → Partially correct but missing key concepts or definitions.
  61–75  → Mostly correct with minor inaccuracies or gaps.
  76–89  → Correct, clear, and well-explained.
  90–100 → ONLY for exceptionally complete, precise, and insightful answers that go beyond the expected response.

Deduction Rules:
  - Unanswered question → score 0 for that question. No exceptions.
  - Vague or irrelevant answer → maximum 30 for that question.
  - Partial answer missing half the expected content → maximum 55 for that question.

Calibration Guideline:
  - A student who answers ~60% of questions correctly should score overall 50–65.
  - A student who answers ~80% correctly but not exceptionally should score 70–80.
  - Do NOT give 90+ unless answers are genuinely exceptional across ALL questions.
  - DO NOT inflate scores to be polite or encouraging. Be objective and strict.
  - answer_quality tags in the transcript (correct / partial / incorrect / unanswered) MUST influence scores directly.

Difficulty Calibration:
  - If difficulty is "easy", apply the rubric as-is.
  - If difficulty is "medium", penalise shallow or incomplete answers more strictly.
  - If difficulty is "hard", only deep, precise answers should score above 75.
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

Task:
1. For EACH question-answer pair in the transcript, assign an individual score using the rubric above.
2. Compute overall_score = weighted average of all per-question scores (rounded to nearest integer).
3. Score subject_knowledge_score, communication_score, and confidence_score independently based on observed quality.
4. Generate strengths, weaknesses, topics_to_improve, and ai_feedback based on the actual transcript — not generic praise.

Return ONLY valid JSON with EXACTLY these keys (no extras):
{
  "overall_score": <integer 0-100>,
  "subject_knowledge_score": <integer 0-100>,
  "communication_score": <integer 0-100>,
  "confidence_score": <integer 0-100>,
  "question_breakdown": [
    {
      "question_number": <integer>,
      "question": "<the question asked>",
      "student_answer_summary": "<brief summary of what the student said>",
      "answer_quality": "<correct|partial|incorrect|unanswered>",
      "score": <integer 0-100>,
      "max_score": 100,
      "comment": "<one sentence explaining the score>"
    }
  ],
  "strengths": ["<string>"],
  "weaknesses": ["<string>"],
  "topics_to_improve": ["<string>"],
  "ai_feedback": "<paragraph — objective summary, NOT generic praise>",
  "final_rating": "<Excellent|Good|Average|Poor>"
}
  `;

  try {
    const response = await axios.post(
      GROK_API_URL,
      {
        messages: [
          { role: 'system', content: 'You are a strict AI examiner. You output ONLY valid JSON. You never inflate scores. You follow the scoring rubric exactly.' },
          { role: 'user', content: prompt }
        ],
        model: 'grok-4.5',
        temperature: 0.1
      },
      {
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${GROK_API_KEY}`
        }
      }
    );
    let content = response.data.choices[0].message.content;
    content = content.replace(/```json/g, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(content);

    // Safety net: if question_breakdown exists, recompute overall_score from it
    // to prevent the LLM from giving a high holistic score despite low per-question scores.
    if (Array.isArray(parsed.question_breakdown) && parsed.question_breakdown.length > 0) {
      const totalScore = parsed.question_breakdown.reduce((sum, q) => sum + (Number(q.score) || 0), 0);
      parsed.overall_score = Math.round(totalScore / parsed.question_breakdown.length);
    }

    return parsed;
  } catch (err) {
    console.error("Grok AI Error (evaluate):", err.response?.data || err.message);
    throw new Error('Failed to evaluate viva session');
  }
}

module.exports = {
  compareVivaWithSubmission,
  generateNextVivaQuestion,
  evaluateVivaSession
};
