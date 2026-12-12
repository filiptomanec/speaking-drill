import { describe, expect, it } from "vitest";
import {
  type Cell,
  checkItem,
  countWords,
  drawCells,
  emptyKnown,
  type GeneratedItem,
  ItemSchema,
  limitsFor,
  remember,
  requestParams,
  SYSTEM,
  toItemRow,
  userPrompt,
} from "../../scripts/content-lib";
import { FUNCTIONS, GENERATOR_PROMPT_VERSION, GRAMMAR_TARGETS, LIMITS, SITUATIONS } from "../../scripts/content-profile";

function rng(seed = 1) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const situation = (key: string) => SITUATIONS.find((s) => s.key === key)!;
const fn = (key: string) => FUNCTIONS.find((f) => f.key === key)!;
const share = (cells: Cell[], test: (c: Cell) => boolean) => cells.filter(test).length / cells.length;

describe("the matrix", () => {
  it("every topic offers only known functions and at least one mode", () => {
    const keys = new Set<string>(FUNCTIONS.map((f) => f.key));
    const topics = new Set<string>();
    for (const s of SITUATIONS) {
      for (const f of s.functions) expect(keys.has(f)).toBe(true);
      for (const t of s.topics) {
        expect(topics.has(t.key)).toBe(false);
        topics.add(t.key);
        for (const f of t.functions ?? []) expect(keys.has(f)).toBe(true);
        expect(t.modes ?? ["translation"]).not.toHaveLength(0);
      }
    }
  });

  it("covers the areas the audit found missing", () => {
    for (const key of ["call", "recap", "retro", "demo", "onboarding", "feedback", "small_talk"]) expect(situation(key)).toBeDefined();
    for (const key of ["agree", "summarize", "feedback", "apologize", "buy_time", "introduce", "thank"]) expect(fn(key)).toBeDefined();
    const interview = situation("interview").topics.map((t) => t.key);
    expect(interview).toEqual(expect.arrayContaining(["interview-intro", "interview-behavioural", "interview-practical", "interview-questions"]));
  });
});

describe("drawCells", () => {
  it("draws the requested number of valid cells, with a majority of translations", () => {
    const cells = drawCells(300, new Map(), rng(42));
    expect(cells).toHaveLength(300);
    const translation = share(cells, (c) => c.mode === "translation");
    expect(translation).toBeGreaterThan(0.45);
    expect(translation).toBeLessThan(0.75);
    for (const c of cells) {
      expect(c.situation.topics).toContain(c.topic);
      expect(c.topic.functions ?? c.situation.functions).toContain(c.fn.key);
      if (c.topic.modes) expect(c.topic.modes).toContain(c.mode);
    }
  });

  it("by default draws only levels 1–3, mostly 1 and 2", () => {
    const cells = drawCells(300, new Map(), rng(7));
    for (const c of cells) expect([1, 2, 3]).toContain(c.level);
    expect(share(cells, (c) => c.level <= 2)).toBeGreaterThan(0.8);
  });

  it("covers every situation and every topic in a 300-item run", () => {
    const cells = drawCells(300, new Map(), rng(5));
    const topics = new Set(cells.map((c) => c.topic.key));
    for (const s of SITUATIONS) for (const t of s.topics) expect(topics.has(t.key)).toBe(true);
  });

  it("gives the job interview 15–30 % and keeps refusing and objecting under 15 %", () => {
    const cells = drawCells(400, new Map(), rng(11));
    const interview = share(cells, (c) => c.situation.key === "interview");
    expect(interview).toBeGreaterThan(0.15);
    expect(interview).toBeLessThan(0.3);
    expect(share(cells, (c) => c.fn.key === "refuse" || c.fn.key === "push_back")).toBeLessThan(0.15);
  });

  it("can be limited to some situations and to other levels", () => {
    const cells = drawCells(60, new Map(), rng(3), { situations: ["call", "interview"], levels: { 4: 1, 5: 1 } });
    for (const c of cells) {
      expect(["call", "interview"]).toContain(c.situation.key);
      // Translation stops at level 4; level 5 is an open interview question.
      if (c.level === 5) expect(c).toMatchObject({ mode: "quick_answer", situation: { key: "interview" } });
      else expect(c.level).toBe(4);
    }
    expect(() => drawCells(1, new Map(), rng(1), { situations: ["nope"] })).toThrow();
  });

  it("records what it used so later rounds balance against it", () => {
    const used = new Map<string, number>();
    drawCells(20, used, rng(2));
    const total = [...used.entries()].filter(([k]) => k.startsWith("s|")).reduce((s, [, n]) => s + n, 0);
    expect(total).toBe(20);
  });
});

describe("prompts", () => {
  const cell: Cell = { mode: "translation", situation: situation("standup"), topic: situation("standup").topics[1], fn: fn("ask"), level: 2 };

  it("lists the cell, its word limits, sentences to avoid and target phrases already taken", () => {
    const p = userPrompt(cell, ["Already used one."], ["waiting for"]);
    expect(p).toContain("Exercise type: translation");
    expect(p).toContain("Situation: daily standup");
    expect(p).toContain("Register: casual");
    expect(p).toContain("Topic: being blocked or waiting for someone");
    expect(p).toContain("Level: 2");
    expect(p).toContain("the Czech sentence at most 12 words; each English reference at most 12 words");
    expect(p).toContain("- Already used one.");
    expect(p).toContain("Target phrases already used: waiting for");
    expect(userPrompt(cell, [])).toContain("Avoid: (nothing yet)");
    expect(userPrompt({ ...cell, mode: "quick_answer", level: 1 }, [])).toContain("the question at most 10 words; each example answer at most 20 words");
  });

  it("leaves room for the model's thinking before the JSON (regression: 4 000 tokens could cut items off)", () => {
    const cell = drawCells(1, new Map(), rng(3))[0];
    expect(requestParams(cell, [], "claude-opus-5-5").max_tokens).toBeGreaterThanOrEqual(16000);
  });

  it("the system prompt forbids real company names and asks for short spoken sentences", () => {
    expect(SYSTEM).toMatch(/Never invent or mention real company names/);
    expect(SYSTEM).toMatch(/One idea per sentence/);
    expect(SYSTEM).toMatch(/Write the Czech sentence first/);
    expect(SYSTEM).toMatch(/copied word for word from one of the reference answers/);
    expect(SYSTEM).toMatch(/"grammar_target": only a label/);
    expect(SYSTEM).toMatch(/He sees only the question and the context line/);
    expect(SYSTEM).toMatch(/starts with a direct answer to the question/);
    expect(SYSTEM).toMatch(/the context must also give 2–3 facts of that situation/);
    expect(SYSTEM).toMatch(/the context lists 2–3 options after a colon/);
    expect(SYSTEM).toMatch(/says what thing they are talking about and what state it is in/);
    expect(SYSTEM).toMatch(/At most two short sentences and 140 characters/);
  });

  it("the grammar label is restricted to the list by the output schema", () => {
    const schema = JSON.stringify(requestParams(cell, [], "m").output_config.format.schema);
    expect(schema).toContain(GRAMMAR_TARGETS[0]);
    expect(schema).toContain("fixed everyday phrases");
  });
});

describe("word limits", () => {
  it("counts spoken words: contractions are one word, a dash is none", () => {
    expect(countWords("You're on mute.")).toBe(3);
    expect(countWords("Sorry – go ahead.")).toBe(3);
    expect(countWords("  Mám   dvouměsíční výpovědní lhůtu. ")).toBe(4);
  });

  it("follows the table from the audit", () => {
    expect(LIMITS.translation).toEqual({ prompt: [8, 12, 15, 18], reference: [8, 12, 15, 18] });
    expect(LIMITS.quick_answer).toEqual({ prompt: [10, 12, 15, 20, 20], reference: [20, 30, 40, 50, 60] });
    expect(limitsFor({ mode: "quick_answer", level: 5 })).toEqual({ prompt: 20, reference: 60 });
  });
});

describe("checkItem", () => {
  const call = situation("call");
  const translation: Cell = { mode: "translation", situation: call, topic: call.topics[0], fn: fn("explain"), level: 1 };
  const quick: Cell = { mode: "quick_answer", situation: call, topic: call.topics[0], fn: fn("explain"), level: 1 };
  const make = (over: Partial<GeneratedItem>): GeneratedItem =>
    ItemSchema.parse({
      prompt: "Promiň, vypadl mi zvuk.",
      context: "Na callu s kolegou.",
      meaning_units: [{ type: "what", value: "the sound dropped" }],
      reference_answers: ["Sorry, I lost the sound.", "Sorry, my audio dropped."],
      target_phrase: "I lost the sound",
      grammar_target: "past simple for finished work",
      tags: ["calls"],
      ...over,
    });
  const quickItem = (over: Partial<GeneratedItem>) =>
    make({
      prompt: "Can you see my screen?",
      context: "Na callu s kolegou. Sdílí obrazovku, ale je dost malá.",
      reference_answers: ["Yes, I can see it. It's a bit small, though.", "Not yet. I think it's still loading."],
      target_phrase: "I can see it",
      meaning_units: [
        { type: "point", value: "yes or no" },
        { type: "point", value: "one detail" },
      ],
      ...over,
    });

  it("accepts a short spoken item", () => {
    expect(checkItem(translation, make({}))).toEqual([]);
    expect(checkItem(quick, quickItem({}))).toEqual([]);
  });

  it("rejects a prompt or a reference over the limit of its level", () => {
    const long = make({ prompt: "Promiň, na chvilku mi úplně vypadl zvuk i obraz, můžeš to zopakovat?" });
    expect(checkItem(translation, long)).toEqual(["prompt has 12 words, limit 8"]);
    expect(checkItem({ ...translation, level: 2 }, long)).toEqual([]);
    const longRef = make({ reference_answers: ["Sorry, I lost the sound for a moment there, I think.", "Sorry, my audio dropped."] });
    expect(checkItem(translation, longRef)).toEqual(["reference has 11 words, limit 8"]);
  });

  it("wants the target phrase word for word in a reference, 2–7 words, without an ellipsis", () => {
    expect(checkItem(translation, make({ target_phrase: "I've lost the sound" }))).toEqual(["target phrase is not word for word in a reference"]);
    expect(checkItem(translation, make({ target_phrase: "i lost THE sound" }))).toEqual([]);
    expect(checkItem(translation, make({ target_phrase: "Sorry" }))).toContain("target phrase has 1 words, must be 2–7");
    expect(checkItem(translation, make({ target_phrase: "Sorry, … the sound" }))).toContain("target phrase has an ellipsis");
    const apostrophe = make({ reference_answers: ["Sorry, I can’t hear you.", "Sorry, I can't hear anything."], target_phrase: "I can't hear you" });
    expect(checkItem(translation, apostrophe)).toEqual([]);
  });

  it("wants direct speech with one question in a quick-answer prompt", () => {
    expect(checkItem(quick, quickItem({ prompt: "Can you see it? Is it big enough?" }))).toEqual(["more than one question in the prompt"]);
    expect(checkItem(quick, quickItem({ prompt: "How would you respond to a colleague?" }))).toEqual(["prompt describes a scenario instead of direct speech"]);
    expect(checkItem(quick, quickItem({ prompt: "Imagine your screen froze. What now?" }))).toEqual(["prompt describes a scenario instead of direct speech"]);
    expect(checkItem(quick, quickItem({ prompt: "Vidíš moji obrazovku?" }))).toEqual(["quick-answer prompt is not English"]);
  });

  it("wants a short first example answer", () => {
    const long = quickItem({ reference_answers: ["Yes, I can see it. It's small. Can you zoom in?", "Not yet. I think it's still loading."] });
    expect(checkItem(quick, long)).toEqual(["first example answer has more than two sentences"]);
  });

  it("a closed question that trains refusing, objecting or clarifying needs his position in the context", () => {
    const disagree = situation("disagree");
    const cell: Cell = { mode: "quick_answer", situation: disagree, topic: disagree.topics[0], fn: fn("push_back"), level: 1 };
    const skip = quickItem({
      prompt: "Can we skip the tests for this quick fix?",
      context: "Kolega chce mergnout opravu bez testů.",
      reference_answers: ["I'd prefer not to. It's risky.", "No, sorry. Let's run them first."],
      target_phrase: "I'd prefer not to",
    });
    expect(checkItem(cell, skip)).toEqual(["closed question with a hidden position: the context must say what he wants"]);
    expect(checkItem(cell, { ...skip, context: "Kolega chce mergnout opravu bez testů. Nesouhlasíš – řekni proč." })).toEqual([]);
    expect(checkItem(cell, { ...skip, prompt: "What do you think about skipping the tests here?" })).toEqual([]);
    expect(checkItem({ ...cell, fn: fn("explain") }, skip)).toEqual([]);
  });

  it("a question about a scene he cannot see needs its facts in a short context", () => {
    const planning = situation("planning");
    const cell: Cell = { mode: "quick_answer", situation: planning, topic: planning.topics[0], fn: fn("explain"), level: 1 };
    const hardest = quickItem({
      prompt: "Which part of this task is the hardest to estimate?",
      context: "Na refinementu se tě product owner ptá, kde je v odhadu největší nejistota.",
      reference_answers: ["The API part, because the backend isn't ready.", "Testing, I think. Bugs are hard to predict."],
      target_phrase: "because the backend isn't ready",
    });
    expect(checkItem(cell, hardest)).toEqual([
      "question about a scene he cannot see: the context must give its facts",
      "question asks him to choose: the context must list the options",
    ]);
    const facts = "Refinement, ptá se product owner. Úkol: UI, napojení na API a testy. Backend ještě není hotový.";
    expect(checkItem(cell, { ...hardest, context: facts })).toEqual([]);
    // A choice needs the options listed, not just any facts.
    const noOptions = "Refinement, ptá se product owner. Backend ještě není hotový.";
    expect(checkItem(cell, { ...hardest, context: noOptions })).toEqual(["question asks him to choose: the context must list the options"]);
    const first = { ...hardest, prompt: "Production is down. What do we do first?", context: "Incident, ptá se vedoucí. Možnosti: zjistit dopad, rollback, vypnout flag." };
    expect(checkItem(cell, first)).toEqual([]);
    expect(checkItem(cell, { ...first, prompt: "Should we roll back or turn off the flag?", context: noOptions })).toEqual([]);
    expect(checkItem(cell, { ...hardest, context: `${facts} ${facts}` })).toEqual(["context is longer than 140 characters"]);
    for (const prompt of ["What did you get done yesterday?", "Is that realistic?", "Did you look at my PR?"]) {
      expect(checkItem(cell, { ...hardest, prompt })).toContain("question about a scene he cannot see: the context must give its facts");
    }
    // His own experience or general knowledge needs no facts.
    expect(checkItem(cell, { ...hardest, prompt: "How do you usually estimate a new feature?" })).toEqual([]);
    const interview = situation("interview");
    const story = { ...hardest, prompt: "Tell me about a deadline you missed. What happened?" };
    expect(checkItem({ ...cell, situation: interview, topic: interview.topics[0] }, story)).toEqual([]);
  });

  it("keeps written-style linkers and slang out of spoken references", () => {
    const linker = quickItem({ reference_answers: ["Yes, I can see it. However, it's small.", "Not yet. I think it's still loading."] });
    expect(checkItem(quick, linker)).toEqual(["written-style linker in a spoken reference"]);
    const interview = situation("interview");
    expect(checkItem({ ...quick, situation: interview, topic: interview.topics[0] }, linker)).toEqual([]);
    const slang = quickItem({ reference_answers: ["Yes, I can see it. I reckon it's fine.", "Not yet. I think it's still loading."] });
    expect(checkItem(quick, slang)).toEqual(["slang above B1 in a reference"]);
  });

  it("wants a spoken situation in the context line", () => {
    expect(checkItem(translation, make({ context: "Píšeš kolegovi na Slacku." }))).toEqual(["context is a written situation"]);
    expect(checkItem(translation, make({ context: "Na demu popíšeš novou funkci." }))).toEqual([]);
  });

  it("rejects sentences and target phrases the set already has", () => {
    const known = emptyKnown();
    remember(known, { mode: "translation", prompt: "Promiň, vypadl mi zvuk!", reference_answers: ["Sorry, the sound is gone."], target_phrase: "I lost the sound" });
    expect(checkItem(translation, make({}), known)).toEqual(["prompt duplicates an existing sentence"]);
    // A near-duplicate: one word changed in a longer sentence.
    remember(known, { mode: "translation", prompt: "Můžeme ten bod probrat až po callu?", reference_answers: ["Can we talk about this after the call?"], target_phrase: "after the call" });
    const near = make({
      prompt: "Můžeme tenhle bod probrat až po callu?",
      reference_answers: ["Can we discuss it later?", "Let's take it offline."],
      target_phrase: "take it offline",
    });
    expect(checkItem(translation, near, known)).toEqual(["prompt duplicates an existing sentence"]);
    const sameEnglish = make({ prompt: "Proberme to po callu, jo?", reference_answers: ["Can we talk about this after the call?", "Let's take it offline."], target_phrase: "take it offline" });
    expect(checkItem(translation, sameEnglish, known)).toEqual(["reference duplicates an existing sentence"]);
    // The same target phrase may appear twice in the set, not a third time.
    const other = make({ prompt: "Sorry, nic neslyším.", reference_answers: ["Sorry, I lost the sound again.", "Sorry, I can't hear."] });
    expect(checkItem(translation, other, known)).toEqual([]);
    remember(known, { mode: "translation", prompt: "x", reference_answers: [], target_phrase: "I lost the sound" });
    expect(checkItem(translation, other, known)).toEqual(["target phrase already used twice"]);
  });
});

describe("toItemRow", () => {
  const interview = situation("interview");
  const cell: Cell = { mode: "quick_answer", situation: interview, topic: interview.topics[0], fn: fn("introduce"), level: 1 };
  const item = ItemSchema.parse({
    prompt: "  Tell me a bit about yourself. ",
    context: " Pohovor, ptá se tě vedoucí týmu. ",
    meaning_units: [
      { type: "point", value: "role" },
      { type: "point", value: "experience" },
      { type: "point", value: "team" },
      { type: "point", value: "one more" },
    ],
    reference_answers: [" I'm a React Native developer. I lead a small team. ", "I've been a frontend developer for six years.", "Three."],
    target_phrase: " I lead a small team ",
    grammar_target: "present simple for facts and routines",
    tags: [" Interview ", "introduction"],
  });

  it("trims, keeps two references for a quick answer and stamps topic, model and prompt version", () => {
    const row = toItemRow(cell, item, "claude-opus-5-5");
    expect(row).toMatchObject({
      mode: "quick_answer",
      prompt: "Tell me a bit about yourself.",
      context: "Pohovor, ptá se tě vedoucí týmu.",
      situation: "interview",
      communicative_function: "introduce",
      grammar_target: "present simple for facts and routines",
      level: 1,
      reference_answers: ["I'm a React Native developer. I lead a small team.", "I've been a frontend developer for six years."],
      target_phrase: "I lead a small team",
      tags: ["interview-intro", "interview", "introduction"],
      source: "generated",
      generator_model: "claude-opus-5-5",
      generator_prompt_version: GENERATOR_PROMPT_VERSION,
    });
    expect(row!.meaning_units).toHaveLength(3);
    expect(GENERATOR_PROMPT_VERSION).toBe("content-v2");
  });

  it("drops items that fail the checks", () => {
    expect(toItemRow(cell, { ...item, reference_answers: ["I lead a small team.", "  "] }, "m")).toBeNull();
    expect(toItemRow(cell, { ...item, prompt: " " }, "m")).toBeNull();
    expect(toItemRow(cell, { ...item, target_phrase: "ship a feature" }, "m")).toBeNull();
  });
});
