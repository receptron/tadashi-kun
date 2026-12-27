import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { detectCandidates, type Tokenize } from "../src/core/detect.js";
import { createTokenizer } from "../src/node/tokenizer.js";

// Short quotes from public texts, each labelled by hand with what should be asked about it:
// 労働基準法・個人情報の保護に関する法律・国家公務員等の旅費に関する法律 (e-Gov),
// 厚生労働省「モデル就業規則」, and the e-Tax terms of use.
type Labelled = {
  quote: string;
  permission?: string[];
  exception?: string[];
  discretion?: string[];
};

const MAY: Labelled[] = [
  { quote: "厚生労働省令で別段の定めをすることができる。", permission: ["ことができる"] },
  { quote: "行政官庁は、その許可を取り消すことができる。", permission: ["ことができる"] },
  { quote: "いつでも退職することができる。", permission: ["ことができる"] },
  { quote: "請求された時刻を変更することができる。", permission: ["ことができる"] },
  {
    quote: "時間単位で年次有給休暇を与えることができます（労基法第３９条第４項）。",
    permission: ["ことができます"],
  },
  { quote: "就業規則を別に作ることもできます。", permission: ["できます"] },
  {
    quote: "各事業場において任意に休暇の対象とすることができます。",
    permission: ["ことができます"],
  },
  { quote: "休業補償又は障害補償を行わなくてもよい。", permission: ["なくてもよい"] },
  {
    quote: "医師が支障がないと認めた業務に就かせることは、差し支えない。",
    permission: ["差し支えない"],
  },
  {
    quote: "同項ただし書の規定による割増賃金を支払うことを要しない。",
    permission: ["要しない"],
  },
  { quote: "特定の保有個人情報を容易に検索することができるように体系的に構成したもの" },
  { quote: "１週間４０時間を超えて労働させることができるという制度です。" },
  { quote: "匿名加工情報を作成することができるものであること。" },
  { quote: "旅行することができない場合には、変更の申請をしなければならない。" },
  { quote: "電子納税証明書を取得することができる期間" },
  { quote: "最初の１４日間以内であれば即時に解雇することができますが、" },
  { quote: "改正前の規定によつて生じた効力を妨げない。" },
  { quote: "できるだけ具体的に定めてください。" },
];

const EXCEPT: Labelled[] = [
  {
    quote: "ただし、次の各号のいずれかに該当する場合は、この限りでない。",
    exception: ["ただし"],
  },
  {
    quote: "必要なこれに代わるべき措置をとるときは、この限りでない。",
    exception: ["この限りでない"],
  },
  {
    quote: "休憩時間を除き一週間について四十時間を超えて、労働させてはならない。",
    exception: ["除き"],
  },
  {
    quote: "法令に基づく場合を除くほか、個人データを第三者に提供してはならない。",
    exception: ["除く"],
  },
  { quote: "特定屋外喫煙場所を除き、敷地内禁煙です。", exception: ["除き"] },
  { quote: "契約を更新しない旨が明示されている場合を除きます。", exception: ["除き"] },
  {
    quote: "但し、公の職務の執行に妨げがない限り、変更することができる。",
    exception: ["但し"],
    permission: ["ことができる"],
  },
  {
    quote: "遂行するため必要な場合に限り、利用することができる。",
    exception: ["限り"],
    permission: ["ことができる"],
  },
  { quote: "免許証の写し（ただし、免許証を有する場合に限る。）", exception: ["ただし"] },
  { quote: "第三十三条第一項ただし書の規定による延長の時間" },
  { quote: "前項但書後段の場合においては、行政官庁の認定を受けなければならない。" },
  { quote: "前項ただし書の規定による届出があつた場合において、" },
  { quote: "利用目的をできる限り特定しなければならない。" },
  { quote: "手数料の額は、できる限り利用しやすい額とする。" },
];

const AT_DISCRETION: Labelled[] = [
  { quote: "不適格と認めた者は、解雇することがある。", discretion: ["解雇することがある"] },
  { quote: "労働者を関係会社へ出向させることがある。", discretion: ["出向させることがある"] },
  { quote: "従事する業務の変更を命ずることがある。", discretion: ["命ずることがある"] },
  { quote: "前項の休日を他の日と振り替えることがある。", discretion: ["振り替えることがある"] },
  { quote: "これらを繰り上げ、又は繰り下げることがある。", discretion: ["繰り下げることがある"] },
  { quote: "退職金の全部又は一部を支給しないことがある。", discretion: ["支給しないことがある"] },
  { quote: "試用期間を短縮し、又は設けないことがある。", discretion: ["設けないことがある"] },
  { quote: "他の職務に就かせることがある。", discretion: ["就かせることがある"] },
  { quote: "前項の規定にかかわらず昇給を行うことがある。", discretion: ["行うことがある"] },
  { quote: "減給又は出勤停止とすることがある。", discretion: ["出勤停止とすることがある"] },
  { quote: "時季を指定して取得させることがある。", discretion: ["取得させることがある"] },
  { quote: "本システムの一部のサービスが利用できない場合があります。" },
  { quote: "当該週の実労働時間が週の法定労働時間を超える場合があります。" },
  { quote: "懲戒権の濫用と判断される場合があります。" },
  { quote: "電子納税が行えない場合があることを了承する。" },
  { quote: "労働契約が成立していると解される場合がありますが、" },
  { quote: "懲戒処分を受けたことがある者は申告する。" },
  { quote: "通信障害により、接続が切れることがある。" },
];

const KINDS = ["permission", "exception", "discretion"] as const;

const state: { tokenize: Tokenize } = { tokenize: () => [] };

before(async () => {
  state.tokenize = await createTokenizer();
});

const excerpts = (quote: string, kind: string): string[] =>
  detectCandidates(splitArticles(`第1条 ${quote}`), state.tokenize)
    .filter((candidate) => candidate.kind === kind)
    .map((candidate) => candidate.excerpt);

const expectLabels = (labelled: Labelled[]): void => {
  labelled.forEach((entry) =>
    KINDS.forEach((kind) =>
      assert.deepEqual(excerpts(entry.quote, kind), entry[kind] ?? [], `${kind}: ${entry.quote}`),
    ),
  );
};

describe("phrases from public texts, labelled by hand", () => {
  it("asks whether a permission has conditions, only where one is granted", () => {
    expectLabels(MAY);
  });

  it("asks about the reach of an exception, not about a proviso named elsewhere", () => {
    expectLabels(EXCEPT);
  });

  it("asks when a decision is made, not when something may merely happen", () => {
    expectLabels(AT_DISCRETION);
  });
});
