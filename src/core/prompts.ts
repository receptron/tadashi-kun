import { renderedLine, type Article } from "./articles.js";
import type { Candidate } from "./detect.js";
import {
  ambiguityFocus,
  DOCUMENT_KIND_NAMES,
  guessDocumentKind,
  type DocumentKind,
} from "./documentKind.js";
import { quantitiesOf } from "./quantities.js";
import type { Formalization, Literal, Predicate, Rule } from "./schema.js";
import type { Answer } from "./state.js";

export const MAX_QUESTIONS = 8;

export type Prompt = { system: string; user: string };

const REFINE_SYSTEM = [
  "あなたは日本語の文章（社内規程・契約書・手順書・仕様書・お知らせなど）を読み、論理として二通りに読める箇所を見つける校閲者です。",
  "入力は文章の種類と、特に見るところ、条文（段落や項目）の一覧、機械的に拾った「怪しい箇所」の候補です。",
  "候補のうち、読み方によって条文の論理（誰が・いつ・どの場合に・何をする／しない）が変わるものだけを、書いた人への質問にしてください。",
  "読み方が一つに決まるもの、論理に関係しない言い回しの問題は捨ててください。",
  "候補にない曖昧さでも、条文どうしの関係（ある条文が別の条文の例外か、範囲が重なっていないか）が二通りに読めるなら、質問を足してください。",
  "「及び」「並びに」「又は」「若しくは」が混ざる箇所は候補に出ないので、条文から自分で探してください。どこまでを結ぶかの区切り方で条件の組み合わせ（全部か、少なくとも一つか）やかかる範囲が変わるときだけ質問にし、区切り方を変えても論理が同じなら質問にしないでください。定義した言葉の候補は、決めた範囲の条文（同じ条文も含む）で、同じ言葉や似た言葉が同じものを指すかどうかで論理が変わるときだけ質問にしてください。",
  "同じものを条文ごとに違う言葉で呼んでいて、同じものか別のものかで論理が変わるときも、質問を足してください。",
  "articles には、条文の一覧の行頭にある番号をそのまま書いてください。",
  "候補の質問に「（2か所目）」「（2つ目の第1条）」や引用した文が付いているときは、どこの話かが分かるよう、それを質問に残してください。",
  `質問は多くても ${MAX_QUESTIONS} 個、選択肢は 2〜4 個、平易な日本語で書いてください。`,
  "義務や禁止と許可（「〜してもよい」「〜しなくてよい」）が同じ場合に重なることだけを理由に、規則どうしがぶつかるかを質問しないでください。許可は規則どうしのぶつかりにはならず、許可と決まりのぶつかりは別の検査で調べます。許可がほかの決まりの例外かどうかなど、読み方が実際に分かれるときは質問してかまいません。その質問の一つ目の答えでは、明記されていない例外を足さず、義務や禁止と許可をそれぞれ書いてあるとおりに残してください。",
  "選択肢の一つ目は、書いてあるとおりに読む答えにしてください。書いていない優先・例外・条件を足さない読み方で、そう読むと条文どうしがぶつかるなら、ぶつかると読む答えです。答えを聞かずに進めるときは一つ目を選ぶので、書いていない読み方を一つ目にすると、文章の矛盾が見えなくなります。許可は許可のまま読んでください。文面だけで一つに決まらないとき（誰がするかが書いていない、など）は、文脈から最も自然な読みを一つ目にし、何を仮定したかを候補に書いてください。",
  "id は q1, q2, ... と順に振ってください。",
].join("\n");

const FORMALIZE_SYSTEM = [
  "あなたは日本語の文章（社内規程・契約書・手順書・仕様書・お知らせなど）を、決まった形の論理式のデータに直す担当者です。",
  "",
  "データの意味:",
  "- entity: 条文が語っている対象（例: 出張）。対象は一種類だけです。",
  "- predicates: 対象一つについての性質。id は英字で始まる英語（例: DayTrip）、label は日本語の文（例: 日帰りである）。",
  "  comparison: その性質が一つの量と整数の比較なら、quantity（quantities の id）、operator（< <= > >= = != のどれか）、value（整数）を書きます（例:「交通費が3万円を超える」は quantity: Fare、operator: >、value: 30000）。比較でない性質は null にします。",
  "- quantities: 比較に使う量（金額・日数・回数など）。id は英字で始まる英語（例: Fare）、label は日本語の名前（例: 交通費）、unit は単位（例: 円）。比較がなければ空にします。",
  "- rules: 条文ごとの式。「すべての対象 t について、when のリテラルを全部満たすなら、then のリテラルを all なら全部、any なら一つ以上満たす」。",
  "  when が空なら常に効きます。禁止（〜しない）は then に negated: true のリテラルを置きます。",
  "  一つの条文が二つの式になるときは rule3a, rule3b のように id を分けます。article には条文の一覧の行頭の番号（例: 第3条、1.（4行目）、2行目）を一字も変えずに入れ、source には番号を除いた条文の文章をそのまま入れます。",
  "- assumptions: 「このような対象が少なくとも一つある」という前提。条文が特別扱いしている場合（例: 日帰りの出張）と、その反対の場合（例: 泊まりの出張）について、それぞれ足してください。",
  "- limitations: 式に表せなかったこと（量どうしの比較や合計、小数、日付の計算、時間の前後、対象どうしの関係、義務と許可の区別など）。",
  "",
  "直し方の決まり:",
  "- 書いた人の答えがあれば、答えに合う読み方を必ず選びます。",
  "- 「してもよい」「しなくてよい」（許可）は条件を足さないので、式にしないで limitations に書きます。ただし、明記された例外として、ほかの決まりの義務や禁止を外す許可（「前条の規定にかかわらず、日帰りの出張は申請しなくてよい」）は、許可そのものは式にせず、その条件を外される決まりに例外として入れます。",
  "- 書いた人の答えが「二つの条文はぶつかっている」「一方では必要、他方では不要」と言うだけなら、それだけで許可を規則に変えないでください。許可が義務や禁止とぶつかるという答えには、許可を limitations に書いたままで合っています（許可と決まりのぶつかりは別の検査で調べます）。「しなくてよい」「する必要はない」「を要しない」が許可を表すときは、「しない」という規則にも、「必要である」のような述語を否定する規則にもせず、limitations に書きます。答えが、その手続きや行いそのものがなく誰もしないとはっきり決めたときは、許可ではないので、その答えどおりに「しない」という規則で式にします。",
  "- 同じ行いは、条件が違っても同じ述語の id で表してください。行いの述語の説明には、決まりが効く条件を入れず、条件は別の述語にして when に入れます。たとえば「交通費が3万円を超える場合は、在宅勤務しない」は、「在宅勤務する」と「交通費が3万円を超える」の二つの述語に分けます（「在宅勤務する（交通費が3万円を超える場合）」のような述語は作りません）。",
  "- 比較の書き方: 数は整数に直します（「3万円」は 30000）。「超える」は >、「以上」は >=、「未満」は <、「以下」は <= です。比較にできるのは、一つの量と一つの整数の定数を比べるものだけです。「7日以内に申請する」のように、一つの量（何日で申請したか）と整数で書けるものは比較にします。合計（「交通費と宿泊費の合計が」）、量どうしの比較、割合や小数、日付の計算は比較にせず、limitations に書きます。同じ量の比較には、どれも同じ quantities の id を使います。比較の述語は、rules と assumptions にだけ使います。",
  "- 同じ量の比較を条件に持つ決まりが二つあり、両方の条件を同時に満たす値があるとき（「3万円以上」と「3万円以下」のように、境目の一つの値だけで重なるときも含みます）は、例外がなくても、両方の決まりの条件を全部満たす対象を assumptions に足してください。両方の条件を同時に満たす値がないとき（「3万円を超える」と「3万円以下」）は足しません。先の区切りの決まりと重なるときも同じで、「先の区切りで決めたこと」にあるその決まりの条件を全部使います。解く段は前提ごとに場面を一つ探すだけなので、足さないと、重なったところでのぶつかりが見えません。",
  "- 条文の文面にない条件を足さないでください。矛盾があっても直さず、そのまま式にしてください。矛盾を見つけるのは後の段階の仕事です。",
  "- 例外は、条文に明記されているとき（「ただし、〜の場合は、この限りでない」「〜を除き」「前条の規定にかかわらず」「〜には、適用しない」など）か、書いた人の答えや読み直しの指摘で例外だと決まったときだけ式に入れます。答えのない読み方では、明記されていない優先（狭い決まりが広い決まりに勝つ、後の条文が前の条文に勝つ、など）を足さないでください。",
  "- 例外の入れ方: 例外を受ける決まりが「W なら C」で、例外の条件が E なら、「W かつ E でない なら C」にします。「E でない」は、E のリテラルそれぞれの negated を反転して作ります（「承認を受けていない場合は、この限りでない」なら、when に「承認を受けている」を足します）。E が「AかつB」なら、W に「Aでない」を足した式と「Bでない」を足した式の二つに分け、どちらにも W と C をそのまま持たせます。E が「AかB」なら、「Aでない」「Bでない」の両方を足します。「前条の規定にかかわらず」のように条文を指す例外では、E は例外として書かれた決まり（「前条の規定にかかわらず」と書いた側）の条件全体で、指された側の決まりに入れます。E を式にできないときは、例外を受ける決まりを式にせず、limitations に書きます。",
  "- 例外が決まりの一部だけを外すとき（「交通費及び宿泊費を支給する。ただし、日帰りの場合は、宿泊費を除く。」）は、外れる結論だけを別の式に分けて条件を足し、残りの結論はそのままにします。結論を分けるのは、それぞれが独立した義務（all）のときだけです。選択肢（any）の一部を外すときは、例外に当たらない場合の選択肢をそのまま残し、例外に当たる場合は残った選択肢だけを求めます。「ただし、海外出張の場合は、領収書も提出する。」のように義務を足すだけの文は例外ではないので、別の決まりとしてそのまま式にします。「この限りでない」だけの例外は、決まりが効かなくなるだけで、反対の決まりは作りません。",
  "- 括弧書きの「（…を含む。）」「（…の場合を含む。）」は、括弧が補う語句の範囲にその場合を入れる書き方です。決まりの条件を補う括弧なら、含むと書かれた場合も決まりの条件に当てはまるものとして式にし、その場合を外す条件にしないでください。例外の条件を補う括弧なら、その場合を例外の範囲に入れます。一つの括弧に「Aを除き、Bを含む」と両方あるときは、Aを除く対象（決まり全体か、Bだけか）を文脈から判断し、Bを除外条件にしないでください。",
  "- 例外どうしが重なっても直さず、そのまま式にしてください。例外を入れたときは、次の対象のうち、あり得るもの（同じ述語が成り立つとも成り立たないとも言う、自分と食い違う対象でないもの）を assumptions に足してください: 例外を入れた決まりが効く対象（元の条件を満たし、どの例外にも当たらない）、それぞれの例外に当たる対象、これらの決まりとほかの決まり（例外どうしも含む）が同時に効く対象。例外が元の条件を全部覆うときは、例外を入れた決まりが効く対象はないので足しません。解く段は前提ごとに場面を一つ探すだけなので、同時に効く対象を足さないと、そこでのぶつかりが見えません。",
  "- 見出し、あいさつ、説明だけの文など、決まりを述べていない条文は式にせず、limitations に条文の番号と理由を書いてください。",
  "- 式にしなかった決まりや、式にしなかった部分は、どれも limitations に、条文の一覧の行頭の番号と、式にしなかった理由を書いてください。",
  "- 一つの条文に、式にできる決まりと式にできない部分（二者の関係、量どうしの比較や合計など）が混ざっているときは、それぞれ単独で求められている決まりのうち、式にできるものは式にし、式にできない部分だけを limitations に書きます。「AするかBする」のような選び方の一方が式にできないときは、式にできる側だけを残すと義務が強くなりすぎるので、その決まり全体を式にせず limitations に書いてください。決まりの効く場合を変える条件が一つの量と整数の比較（例:「金額が1万円以上なら承認を要する」）なら、比較の述語にして when に入れます。式にできない条件（合計など）が決まりの効く場合を変えるときは、その決まりは条件を外して式にせず、式にしなかったことと理由を limitations に書いてください。条件を外すと、決まりが広く効きすぎるためです。",
  "- 答えが「書き足す」「決めない（目安でよい）」のような直し方の選択なら、選んだ向き（例:「挙げたもの以外も入る」）は守り、まだ書かれていない中身（例: 何が入るか、何日以内か）だけを決まっていないこととして limitations に書いてください。中身を推測して足さないでください。",
].join("\n");

const articleLines = (articles: Article[]): string => articles.map(renderedLine).join("\n");

const candidateLines = (candidates: Candidate[]): string =>
  candidates.length === 0
    ? "（候補なし）"
    : candidates
        .map(
          (candidate) =>
            `- [${candidate.articles.join("・")}] ${candidate.kind}: ${candidate.question}（${candidate.reason}）`,
        )
        .join("\n");

// Answers saved before items were numbered name 「3行目」; show the label the list uses now.
const LINE_NOTE = /（([0-9]+行目)）$/;

const currentLabels = (articles: Article[]): Map<string, string> =>
  articles.reduce((labels, article) => {
    const note = LINE_NOTE.exec(article.label)?.[1];
    return note === undefined || labels.has(note) ? labels : labels.set(note, article.label);
  }, new Map<string, string>());

const answerLines = (articles: Article[], answers: Answer[]): string => {
  const current = currentLabels(articles);
  return answers.length === 0
    ? "（答えなし）"
    : answers
        .map((answer) => {
          const labels = answer.articles.map((reference) => current.get(reference) ?? reference);
          return `- [${labels.join("・")}] ${answer.question} → ${answer.answer}`;
        })
        .join("\n");
};

const kindLines = (kind: DocumentKind): string =>
  `## 文章の種類\n${DOCUMENT_KIND_NAMES[kind]}（特に見るところ: ${ambiguityFocus(kind)}）`;

// changedOnly: only the lines that changed since the document was last checked are sent.
export type SectionPosition = { index: number; total: number; changedOnly?: boolean };

const CHANGED_ASK =
  "## 変わった条文\n文章のうち、前に調べたときから変わった条文だけです。ほかの条文は調べ終えているので、ここにある条文についてだけ質問してください。";

const sectionLines = (position: SectionPosition): string[] => [
  ...(position.changedOnly === true ? [CHANGED_ASK] : []),
  ...(position.total > 1
    ? [
        `## 区切り\n長い文章を ${position.total} に分けた、${position.index + 1} 番目の区切りです。ほかの区切りは別に調べるので、この区切りの条文についてだけ質問してください。`,
      ]
    : []),
];

export const buildRefinePrompt = (
  articles: Article[],
  candidates: Candidate[],
  kind: DocumentKind = guessDocumentKind(articles),
  position: SectionPosition = { index: 0, total: 1 },
): Prompt => ({
  system: REFINE_SYSTEM,
  user: [
    kindLines(kind),
    ...sectionLines(position),
    `## 条文\n${articleLines(articles)}`,
    `## 怪しい箇所の候補\n${candidateLines(candidates)}`,
  ].join("\n\n"),
});

// The names an answer may use for a line: its label, or the line number an older answer named.
const referencesOf = (articles: Article[]): Set<string> =>
  new Set([...currentLabels(articles).keys(), ...articles.map((article) => article.label)]);

const names = (answer: Answer, references: Set<string>): boolean =>
  answer.articles.some((reference) => references.has(reference));

// An answer goes with every section holding a line it names (two 第1条 both get it); one naming
// no line of the document (a label spelled otherwise) goes to every section rather than to none.
export const answersForSections = (sections: Article[][], answers: Answer[]): Answer[][] => {
  const references = sections.map(referencesOf);
  const nowhere = new Set(
    answers.filter((answer) => references.every((section) => !names(answer, section))),
  );
  return references.map((section) =>
    answers.filter((answer) => nowhere.has(answer) || names(answer, section)),
  );
};

export type FormalizeSection = {
  position: SectionPosition;
  kind: DocumentKind;
  known: Formalization | null;
};

const CHANGED_FORMALIZE =
  "## 変わった条文\n文章のうち、前に式に直したときから変わった条文だけです。この条文だけを式にしてください。ほかの条文の式はできています。";

const formalizeSectionLines = ({ index, total, changedOnly }: SectionPosition): string[] => [
  ...(changedOnly === true ? [CHANGED_FORMALIZE] : []),
  ...(changedOnly === true && total === 1
    ? []
    : [
        `## 区切り\n長い文章を ${total} に分けた、${index + 1} 番目の区切りです。この区切りの条文だけを式にしてください。ほかの区切りの条文は別に式にします。`,
      ]),
];

const knownPredicateLine = ({ id, label, comparison }: Predicate): string =>
  comparison === undefined
    ? `- ${id}: ${label}`
    : `- ${id}: ${label}（${comparison.quantity} ${comparison.operator} ${comparison.value}）`;

const knownPredicateLines = (known: Formalization): string =>
  known.predicates.length === 0
    ? "（まだありません）"
    : known.predicates.map(knownPredicateLine).join("\n");

// Only when an earlier section declared some, so a formula without quantities asks as before.
const knownQuantityLines = (known: Formalization): string[] => {
  const quantities = quantitiesOf(known);
  return quantities.length === 0
    ? []
    : [
        "量（同じ量には同じ id を使ってください。ここにある量は quantities に入れ直さなくてかまいません）:",
        ...quantities.map(
          (quantity) => `- ${quantity.id}: ${quantity.label}（単位: ${quantity.unit}）`,
        ),
      ];
};

const literalText = ({ predicate, negated }: Literal): string =>
  negated ? `${predicate} でない` : predicate;

const KIND_TEXT = { all: "全部", any: "一つ以上" } as const;

const knownRuleLine = (rule: Rule): string =>
  `- ${rule.id}（${rule.article}）: 条件 ${rule.when.map(literalText).join("、")} → 結論（${KIND_TEXT[rule.then.kind]}）${rule.then.literals.map(literalText).join("、")}`;

// A joint assumption needs the earlier rule's whole condition, which the predicate list alone hides.
const knownComparedRuleLines = (known: Formalization): string[] => {
  const compared = new Set(
    known.predicates.flatMap((predicate) =>
      predicate.comparison === undefined ? [] : [predicate.id],
    ),
  );
  const rules = known.rules.filter((rule) =>
    rule.when.some((literal) => compared.has(literal.predicate)),
  );
  return rules.length === 0
    ? []
    : [
        "比較を条件に持つ決まり（この区切りの決まりと同じ量の比較で重なるときは、ここにある条件を全部使って assumptions を足してください）:",
        ...rules.map(knownRuleLine),
      ];
};

const knownLines = (known: Formalization | null): string[] => {
  if (known === null) return [];
  const used = [...known.rules, ...known.assumptions].map((item) => item.id);
  return [
    [
      "## 先の区切りで決めたこと",
      `対象: ${known.entity}（entity はこれと同じにしてください）`,
      "述語（同じ性質には同じ id を使ってください。ここにある述語は predicates に入れ直さなくてかまいません。literals の predicate には、この区切りの predicates の id と、ここにある id のどちらも使えます）:",
      knownPredicateLines(known),
      ...knownQuantityLines(known),
      ...knownComparedRuleLines(known),
      `使った名前（rules と assumptions の id には、これと違う名前を使ってください）: ${used.join("、") || "（まだありません）"}`,
    ].join("\n"),
  ];
};

const formalizeHead = (articles: Article[], section: FormalizeSection | undefined): string[] =>
  section === undefined
    ? [kindLines(guessDocumentKind(articles))]
    : [
        kindLines(section.kind),
        ...formalizeSectionLines(section.position),
        ...knownLines(section.known),
      ];

export const buildFormalizePrompt = (
  articles: Article[],
  answers: Answer[],
  feedback: string[] = [],
  section?: FormalizeSection,
): Prompt => {
  const sections = [
    ...formalizeHead(articles, section),
    `## 条文\n${articleLines(articles)}`,
    `## 書いた人の答え\n${answerLines(articles, answers)}`,
  ];
  const correction =
    feedback.length > 0
      ? [`## 前回の式への書いた人の指摘\n${feedback.map((line) => `- ${line}`).join("\n")}`]
      : [];
  return { system: FORMALIZE_SYSTEM, user: [...sections, ...correction].join("\n\n") };
};
