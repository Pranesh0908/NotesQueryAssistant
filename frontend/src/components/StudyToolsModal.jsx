import { useCallback, useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { extractErrorMessage } from '../services/api';
import { documentService } from '../services/documentService';

export function StudyToolsModal({
  document: doc,
  initialTab = 'summary',
  onClose,
  onAskSuggested,
  onSuggestionsUpdated,
}) {
  const [activeTab, setActiveTab] = useState(initialTab);

  // Summary state
  const [summary, setSummary] = useState('');
  const [suggestedQuestions, setSuggestedQuestions] = useState(doc?.suggestedQuestions || []);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState('');

  // Quiz & Flashcards state
  const [quizItems, setQuizItems] = useState([]);
  const [quizLoading, setQuizLoading] = useState(false);
  const [quizError, setQuizError] = useState('');
  const [studyMode, setStudyMode] = useState('quiz'); // 'quiz' | 'flashcards'
  const [selectedAnswers, setSelectedAnswers] = useState({});
  const [cardIndex, setCardIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);

  const loadSummary = useCallback(async () => {
    if (!doc) return;
    setSummaryLoading(true);
    setSummaryError('');
    try {
      const data = await documentService.summarizeDocument(doc.id);
      setSummary(data.summary || '');
      if (Array.isArray(data.suggestedQuestions) && data.suggestedQuestions.length > 0) {
        setSuggestedQuestions(data.suggestedQuestions);
        onSuggestionsUpdated?.(doc.id, data.suggestedQuestions);
      }
    } catch (err) {
      setSummaryError(extractErrorMessage(err, 'Failed to generate document summary.'));
    } finally {
      setSummaryLoading(false);
    }
  }, [doc, onSuggestionsUpdated]);

  const loadQuiz = useCallback(async () => {
    if (!doc) return;
    setQuizLoading(true);
    setQuizError('');
    setSelectedAnswers({});
    setCardIndex(0);
    setFlipped(false);
    try {
      const data = await documentService.generateQuiz(doc.id, 5);
      setQuizItems(data.items || []);
    } catch (err) {
      setQuizError(extractErrorMessage(err, 'Failed to generate quiz questions.'));
    } finally {
      setQuizLoading(false);
    }
  }, [doc]);

  useEffect(() => {
    if (!doc) return;
    if (initialTab === 'summary') {
      loadSummary();
    } else {
      loadQuiz();
    }
  }, [doc, initialTab, loadSummary, loadQuiz]);

  const handleTabSwitch = (tab) => {
    setActiveTab(tab);
    if (tab === 'summary' && !summary && !summaryLoading) {
      loadSummary();
    }
    if (tab === 'quiz' && quizItems.length === 0 && !quizLoading) {
      loadQuiz();
    }
  };

  if (!doc) return null;

  const answeredCount = Object.keys(selectedAnswers).length;
  const correctCount = quizItems.reduce((acc, item, idx) => {
    return selectedAnswers[idx] === item.answer ? acc + 1 : acc;
  }, 0);

  const activeCard = quizItems[cardIndex];

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`Study tools for ${doc.originalName}`}>
      <div className="modal-card card">
        <div className="modal-header">
          <div>
            <h2>{doc.originalName}</h2>
            <p className="muted-text">AI-generated study tools grounded in your notes</p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="modal-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'summary'}
            className={`tab-btn ${activeTab === 'summary' ? 'active' : ''}`}
            onClick={() => handleTabSwitch('summary')}
          >
            Summary
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'quiz'}
            className={`tab-btn ${activeTab === 'quiz' ? 'active' : ''}`}
            onClick={() => handleTabSwitch('quiz')}
          >
            Quiz & Flashcards
          </button>
        </div>

        <div className="modal-body">
          {activeTab === 'summary' && (
            <div>
              {summaryLoading ? (
                <div className="state-box">
                  <div className="spinner" style={{ margin: '0 auto 0.6rem' }} />
                  <p className="muted-text">Summarizing your PDF notes...</p>
                </div>
              ) : summaryError ? (
                <div className="state-box state-error" role="alert">
                  <p>{summaryError}</p>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={loadSummary}>
                    Retry
                  </button>
                </div>
              ) : (
                <>
                  <div className="summary-content markdown-body">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{summary}</ReactMarkdown>
                  </div>

                  {suggestedQuestions.length > 0 && (
                    <div className="suggestions-box">
                      <h3>Suggested Questions</h3>
                      <div className="suggestions-list">
                        {suggestedQuestions.map((q) => (
                          <button
                            key={q}
                            type="button"
                            className="suggestion-chip"
                            onClick={() => onAskSuggested(doc.id, q)}
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {activeTab === 'quiz' && (
            <div>
              <div className="quiz-toolbar">
                <div className="quiz-mode-toggle">
                  <button
                    type="button"
                    className={`scope-pill ${studyMode === 'quiz' ? 'active' : ''}`}
                    onClick={() => setStudyMode('quiz')}
                  >
                    Quiz Mode
                  </button>
                  <button
                    type="button"
                    className={`scope-pill ${studyMode === 'flashcards' ? 'active' : ''}`}
                    onClick={() => setStudyMode('flashcards')}
                  >
                    Flashcards
                  </button>
                </div>

                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={loadQuiz}
                  disabled={quizLoading}
                >
                  Regenerate
                </button>
              </div>

              {quizLoading ? (
                <div className="state-box">
                  <div className="spinner" style={{ margin: '0 auto 0.6rem' }} />
                  <p className="muted-text">Generating study questions...</p>
                </div>
              ) : quizError ? (
                <div className="state-box state-error" role="alert">
                  <p>{quizError}</p>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={loadQuiz}>
                    Retry
                  </button>
                </div>
              ) : quizItems.length === 0 ? (
                <div className="state-box state-empty">
                  <p className="muted-text">No quiz questions generated yet.</p>
                </div>
              ) : studyMode === 'quiz' ? (
                <div className="quiz-list">
                  <div className="quiz-score-bar">
                    Score: {correctCount} / {quizItems.length} ({answeredCount} answered)
                  </div>

                  {quizItems.map((item, idx) => {
                    const chosen = selectedAnswers[idx];
                    const isAnswered = chosen !== undefined;

                    return (
                      <div key={idx} className="quiz-question-card">
                        <div className="quiz-q-header">
                          <strong>
                            Q{idx + 1}. {item.question}
                          </strong>
                          <span className="citation-page">p. {item.page}</span>
                        </div>

                        <div className="quiz-options">
                          {(item.options || []).map((opt) => {
                            const isSelected = chosen === opt;
                            const isRight = opt === item.answer;
                            let stateClass = '';
                            if (isAnswered) {
                              if (isRight) stateClass = 'option-correct';
                              else if (isSelected) stateClass = 'option-wrong';
                            }

                            return (
                              <button
                                key={opt}
                                type="button"
                                className={`quiz-option-btn ${stateClass}`}
                                disabled={isAnswered}
                                onClick={() =>
                                  setSelectedAnswers((prev) => ({ ...prev, [idx]: opt }))
                                }
                              >
                                {opt}
                              </button>
                            );
                          })}
                        </div>

                        {isAnswered && item.explanation && (
                          <p className="quiz-explanation">
                            {chosen === item.answer ? 'Correct! ' : `Answer: ${item.answer}. `}
                            {item.explanation}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="flashcard-stage">
                  <div
                    className={`flashcard ${flipped ? 'flipped' : ''}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => setFlipped((prev) => !prev)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setFlipped((prev) => !prev);
                      }
                    }}
                  >
                    <div className="flashcard-label">
                      {flipped ? `Answer (p. ${activeCard.page})` : `Card ${cardIndex + 1} of ${quizItems.length} — Question`}
                    </div>
                    <div className="flashcard-text">
                      {flipped ? activeCard.answer : activeCard.question}
                    </div>
                    {flipped && activeCard.explanation && (
                      <p className="muted-text" style={{ marginTop: '0.6rem' }}>
                        {activeCard.explanation}
                      </p>
                    )}
                    <span className="flashcard-hint">Click card to flip</span>
                  </div>

                  <div className="flashcard-nav">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={cardIndex === 0}
                      onClick={() => {
                        setCardIndex((i) => i - 1);
                        setFlipped(false);
                      }}
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={cardIndex >= quizItems.length - 1}
                      onClick={() => {
                        setCardIndex((i) => i + 1);
                        setFlipped(false);
                      }}
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
