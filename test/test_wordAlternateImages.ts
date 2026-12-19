import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasAlternateImageDifference } from "../src/core/wordAlternateImages.js";
import { ALTERNATE_STRUCTURE_MESSAGE } from "../src/core/wordMessages.js";
import { readDocument } from "../src/node/readDocument.js";
import { readWordTree } from "../src/node/wordParts.js";
import { inFolder, wordWith } from "./wordFiles.js";

const MAIN = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const MARKUP = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const WP_STRICT = "http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";
const PIC = "http://schemas.openxmlformats.org/drawingml/2006/picture";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const VML = "urn:schemas-microsoft-com:vml";
const OFFICE = "urn:schemas-microsoft-com:office:office";
const SHAPES = "http://schemas.microsoft.com/office/word/2010/wordprocessingShape";

const R_STRICT = "http://purl.oclc.org/ooxml/officeDocument/relationships";
const GROUP = "http://schemas.microsoft.com/office/word/2010/wordprocessingGroup";
const picture = (file = 'r:embed="rId5"'): string =>
  `<pic:pic xmlns:pic="${PIC}"><pic:blipFill><a:blip xmlns:r="${R}" xmlns:rs="${R_STRICT}" ${file}/></pic:blipFill></pic:pic>`;
const graphic = (...pictures: string[]): string =>
  `<a:graphic xmlns:a="${A}"><a:graphicData uri="${PIC}">${pictures.join("")}</a:graphicData></a:graphic>`;
const BLIP = graphic(picture());
// A picture inside a group, which mammoth does not reach.
const GROUPED = graphic(`<wpg:wgp xmlns:wpg="${GROUP}">${picture()}</wpg:wgp>`);
// A drawing without a picture, such as a chart, which mammoth reads as nothing.
const UNPICTURED = graphic();
const image = (properties: string, namespace = WP, frame = "inline", graphic = BLIP): string =>
  `<w:drawing><wp:${frame} xmlns:wp="${namespace}"><wp:extent cx="1" cy="1"/><wp:docPr id="1" name="p"${properties}/>${graphic}</wp:${frame}></w:drawing>`;
const described = (text: string): string => image(` descr="${text}"`);
const vml = (attributes: string, shape = "v:shape"): string =>
  `<w:pict><${shape} xmlns:v="${VML}" xmlns:o="${OFFICE}" xmlns:r="${R}"><v:imagedata${attributes}/></${shape.split(" ")[0]}></w:pict>`;
const vmlBox = (inside: string): string =>
  `<w:pict><v:rect xmlns:v="${VML}"><v:textbox><w:txbxContent>${inside}</w:txbxContent></v:textbox></v:rect></w:pict>`;
const framedBox = (inside: string): string =>
  `<w:drawing><wp:anchor xmlns:wp="${WP}"><wp:docPr id="2" name="b"/><a:graphic xmlns:a="${A}"><a:graphicData uri="${SHAPES}"><wps:wsp xmlns:wps="${SHAPES}"><wps:txbx><w:txbxContent>${inside}</w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing>`;
const vmlShape = (attributes: string, inside: string): string =>
  `<w:pict><v:rect xmlns:v="${VML}" xmlns:o="${OFFICE}" xmlns:r="${R}"${attributes}>${inside}</v:rect></w:pict>`;
const both = (form: string): [string, string] => [form, form];
const SVG_COPY =
  '<asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="rId6"/>';
// A picture with its SVG copy, and one with a link, both as Word saves them.
const SVG_PICTURE = image(
  ' descr="A"',
  WP,
  "inline",
  graphic(
    `<pic:pic xmlns:pic="${PIC}"><pic:blipFill><a:blip xmlns:r="${R}" r:embed="rId5"><a:extLst><a:ext>${SVG_COPY}</a:ext></a:extLst></a:blip></pic:blipFill></pic:pic>`,
  ),
);
const LINKED_PICTURE = `<w:drawing><wp:inline xmlns:wp="${WP}"><wp:docPr id="1" name="p" descr="A"><a:hlinkClick xmlns:a="${A}" xmlns:r="${R}" r:id="rId7"/></wp:docPr>${BLIP}</wp:inline></w:drawing>`;
// A picture written wholly in the strict namespaces.
const STRICT_PICTURE = described("A")
  .replace(WP, WP_STRICT)
  .replace(A, "http://purl.oclc.org/ooxml/drawingml/main")
  .replace(PIC, "http://purl.oclc.org/ooxml/drawingml/picture")
  .replace(PIC, "http://purl.oclc.org/ooxml/drawingml/picture")
  .replace(`xmlns:r="${R}"`, `xmlns:r="${R_STRICT}"`);
const UNPROPERTIED = described("A").replace(/<wp:docPr[^>]*\/>/, "");
const linked = (file: string): string => image(' descr="A"', WP, "inline", graphic(picture(file)));
const VML_ALIAS = (ids: string): string =>
  vml(ids).replace(`xmlns:r="${R}"`, `xmlns:r="${R}" xmlns:rs="${R_STRICT}"`);
const GROUPED_VML = `<w:pict><v:group xmlns:v="${VML}"><v:roundrect xmlns:r="${R}"><v:imagedata r:id="rId5"/></v:roundrect></v:group></w:pict>`;
// A boxed picture reached through a table, a tracked insertion and a link.
const wrapped = (text: string): string =>
  `<w:tbl><w:tr><w:tc><w:p><w:ins w:id="1" w:author="a"><w:hyperlink><w:r>${described(text)}</w:r></w:hyperlink></w:ins></w:p></w:tc></w:tr></w:tbl>`;
const PAIRED = image(' descr="A"', WP, "inline", graphic(picture(), picture()));
const twoPictures = (first: string, second: string): string =>
  image(` descr="${first}"`) + image(` descr="${second}"`);
const box = (inside: string): string =>
  `<w:drawing><wps:wsp xmlns:wps="${SHAPES}"><wps:txbx><w:txbxContent>${inside}</w:txbxContent></wps:txbx></wps:wsp></w:drawing>`;
const alternate = (choice: string, fallback: string): string =>
  `<mc:AlternateContent xmlns:mc="${MARKUP}"><mc:Choice Requires="wps">${choice}</mc:Choice><mc:Fallback>${fallback}</mc:Fallback></mc:AlternateContent>`;
const part = (inside: string): string =>
  `<w:document xmlns:w="${MAIN}"><w:body><w:p><w:r>${inside}</w:r></w:p></w:body></w:document>`;
const differences = async (pairs: [string, string][]): Promise<boolean[]> =>
  Promise.all(
    pairs.map(async ([choice, fallback]) =>
      hasAlternateImageDifference(await readWordTree(part(alternate(choice, fallback)))),
    ),
  );
const inPicture = (text: string): string => `<w:p><w:r>${described(text)}</w:r></w:p>`;
const UNFILED = inPicture("A").replace('r:embed="rId5"', "");
const inBoxes = (inside: string): [string, string] => [framedBox(inside), vmlBox(inside)];
// mammoth moves a w:pict's picture after its paragraph; Word shows it in place.
const VML_FIRST = `<w:p><w:r>${vml(' r:id="rId5"')}</w:r><w:r>${described("A")}</w:r></w:p>`;
const VML_LAST = `<w:p><w:r>${described("A")}</w:r><w:r>${vml(' r:id="rId5"')}</w:r></w:p>`;
const control = (...contents: string[]): string =>
  `<w:p><w:sdt><w:sdtPr><w:picture/></w:sdtPr>${contents.map((inside) => `<w:sdtContent><w:r>${inside}</w:r></w:sdtContent>`).join("")}</w:sdt></w:p>`;
const DELETED_MARK = `<w:p><w:pPr><w:rPr><w:del w:id="1" w:author="a"/></w:rPr></w:pPr><w:r>${vml(' r:id="rId5"')}</w:r></w:p><w:p><w:r>${described("A")}</w:r></w:p>`;
const IMAGE_DATA_B = `<v:imagedata xmlns:v="${VML}" xmlns:o="${OFFICE}" xmlns:r="${R}" r:id="rId5" o:title="B"/>`;

const HIDDEN_B = image(' hidden="1" descr="B"');
const besideHidden = (wrap: (inside: string) => string): string =>
  `${wrap(HIDDEN_B)}<w:p><w:r>${described("A")}</w:r></w:p>`;
const inRevision =
  (revision: string) =>
  (inside: string): string =>
    `<w:p><w:${revision} w:id="1" w:author="a"><w:r>${inside}</w:r></w:${revision}></w:p>`;
const inDeletedRow = (inside: string): string =>
  `<w:tbl><w:tr><w:trPr><w:del w:id="1" w:author="a"/></w:trPr><w:tc><w:p><w:r>${inside}</w:r></w:p></w:tc></w:tr></w:tbl>`;

const APART: [string, string][] = [
  [described("A"), described("B")],
  [described("A"), image("")],
  [described("A"), ""],
  ["", described("A")],
  [image(' descr=" " title="A"'), image(' descr=" " title="B"')],
  [described("A"), image(' descr="A"', WP, "anchor") + described("A")],
  [described("A"), vml(' r:id="rId5" o:title="B"')],
  [described("A"), vml(' r:id="rId5"')],
  [described("A"), vml(' r:id="rId5" o:title="A"')],
  [described("A"), image(' descr="B"', WP_STRICT)],
  [described("A"), image(' descr="A"', WP, "inline", UNPICTURED)],
  [described("A"), described("A") + described("A")],
  [described("A"), image(' descr="A"', WP, "inline", graphic(picture(), picture()))],
  [twoPictures("A", "B"), twoPictures("B", "A")],
  [described("A"), image(' descr="A"', WP, "inline", graphic(picture("")))],
  [described("A"), image(' descr="A"', WP, "inline", graphic(picture('r:embed=""')))],
  [described("A"), image(' descr="A"', WP, "inline", GROUPED)],
  [image(""), image("", WP, "inline", GROUPED)],
  [image(""), vml(' r:id="rId5" o:title="A"')],
  [image(""), vml(' r:id="rId5"', 'v:shape alt="A"')],
  [image(""), vml(' r:id="rId5"', "v:oval")],
  [image(""), vml(' r:id=""')],
  [box(""), vml(' o:title="B"')],
  [image(""), `<x:held xmlns:x="urn:example">${image("")}</x:held>`],
  [image("", WP, "inline", GROUPED), image("", WP, "inline", GROUPED)],
  [
    described("A"),
    image(
      ' descr="A"',
      WP,
      "inline",
      graphic(picture(), `<wpg:wgp xmlns:wpg="${GROUP}">${picture()}</wpg:wgp>`),
    ),
  ],
  [
    described("A"),
    image(' descr="A"', WP, "inline", graphic(picture('r:embed="rId5" rs:embed=""'))),
  ],
  [box(inPicture("A")), box(inPicture("B"))],
  [framedBox(inPicture("A")), vmlBox(inPicture("B"))],
  [framedBox(inPicture("A")), vmlBox(UNFILED)],
  [vmlBox(inPicture("A")), vmlBox(inPicture("B"))],
  [vmlShape(' alt="A"', '<v:fill type="frame" r:id="rId5"/>'), vmlShape("", "")],
  [vmlShape("", '<v:fill type="frame" r:id="rId5"/>'), vmlShape("", "")],
  [vmlShape("", '<v:image src="media/p.png" alt="A"/>'), vmlShape("", "")],
  [vmlShape("", '<v:stroke o:relid="rId5"/>'), vmlShape("", "")],
  [vmlShape("", '<v:fill type="frame" o:href="p.png"/>'), vmlShape("", "")],
  ['<w:pict><x:picture xmlns:x="urn:example" href="p.png"/></w:pict>', ""],
  both(image("", WP, "inline", graphic(picture("")))),
  both(image("", WP, "inline", graphic(picture('r:embed="rId5" rs:embed=""')))),
  both(vml(' r:id="rId5"', 'v:shape alt="A"')),
  both(vml(' r:id="rId5"', "v:oval")),
  both(vml(' r:id="rId5" alt="A"')),
  both(
    vmlShape("", '<v:imagedata r:id="rId5"><v:imagedata r:id="rId5" o:title="A"/></v:imagedata>'),
  ),
  both(`<x:held xmlns:x="urn:example">${image("")}</x:held>`),
  inBoxes(VML_FIRST),
  inBoxes(besideHidden(inRevision("ins"))),
  // A VML image Word may show with no file, and title-only pictures titled apart.
  [vml(' r:id=""'), image("")],
  [vml(""), image("")],
  [
    vml(' r:id="rId5" rs:id=""').replace(`xmlns:r="${R}"`, `xmlns:r="${R}" xmlns:rs="${R_STRICT}"`),
    image(""),
  ],
  [image(' title="A"'), image(' descr="" title="B"')],
  [UNPROPERTIED, described("A")],
  [linked('r:link=""'), described("A")],
  [linked('r:link="rId6" rs:link=""'), described("A")],
  [framedBox(wrapped("A")), vmlBox(wrapped("B"))],
  // A fileless picture Word may show, from the choice side.
  [image(' descr="A"', WP, "inline", graphic(picture(""))), described("A")],
  [image(' descr="A"', WP, "inline", graphic(picture('r:embed=""'))), described("A")],
  [
    image(' descr="A"', WP, "inline", graphic(picture('r:embed="rId5" rs:embed=""'))),
    described("A"),
  ],
  // Word shows no hidden frame or shape, and mammoth reads them all.
  [image(' hidden="1" descr="A"', WP, "anchor"), described("A")],
  [image(' hidden="true" descr="A"'), described("A")],
  [image(' descr="A"').replace("<wp:inline ", '<wp:inline hidden="on" '), described("A")],
  [
    framedBox(inPicture("A")).replace('name="b"/>', 'name="b" hidden="true"/>'),
    vmlBox(inPicture("A")),
  ],
  [vmlShape(' style="width:1pt; visibility: hidden"', '<v:imagedata r:id="rId5"/>'), image("")],
  [
    image(
      ' descr="A"',
      WP,
      "inline",
      graphic(
        picture().replace(
          "<pic:blipFill>",
          '<pic:nvPicPr><pic:cNvPr id="0" name="p" hidden="1"/></pic:nvPicPr><pic:blipFill>',
        ),
      ),
    ),
    described("A"),
  ],
  [image(' descr="A" title="T"'), image(' descr="B" title="T"')],
  [framedBox(control(described("A"))), vmlBox(control(described("B")))],
  inBoxes(control("", described("A"))),
  inBoxes(DELETED_MARK),
  [
    LINKED_PICTURE.replace('r:id="rId7"/>', `r:id="rId7">${IMAGE_DATA_B}</a:hlinkClick>`),
    described("A"),
  ],
  [SVG_PICTURE.replace(SVG_COPY, IMAGE_DATA_B), described("A")],
  [
    SVG_PICTURE.replace(
      SVG_COPY,
      `<asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main">${IMAGE_DATA_B}</asvg:svgBlip>`,
    ),
    described("A"),
  ],
];

const ALIKE: [string, string][] = [
  [described("A"), described("A")],
  [image(""), image("")],
  [image(' descr="A"'), image(' descr="A"', WP_STRICT, "anchor")],
  [image(' descr="" title="A"'), image(' title="A"')],
  [image(""), vml(' r:id="rId5"')],
  [image(""), vml(' r:id="rId5" o:title=" "', 'v:shape alt=""')],
  [image(""), vml(' r:id="rId5"', "v:rect")],
  [described("A"), image(' descr="A"', WP, "inline", graphic(picture('r:link="rId6"')))],
  [described("A"), image(' descr="A"', WP, "inline", graphic(picture('rs:embed="rId5"')))],
  [twoPictures("A", "B"), twoPictures("A", "B")],
  [box(""), box("")],
  [framedBox(inPicture("A")), vmlBox(inPicture("A"))],
  [vmlShape("", '<v:fill color="red"/><v:stroke weight="1pt"/>'), vmlShape("", "")],
  [SVG_PICTURE, described("A")],
  [LINKED_PICTURE, described("A")],
  [LINKED_PICTURE.replaceAll("hlinkClick", "hlinkHover"), described("A")],
  [STRICT_PICTURE, described("A")],
  [UNPROPERTIED, image("")],
  [image(' descr="  " title="A"'), described("A")],
  [image(' hidden="off" descr="A"'), described("A")],
  [linked('r:link="" rs:link="rId6"'), described("A")],
  [linked('r:embed="rId5" r:link=""'), described("A")],
  [VML_ALIAS(' r:id="" rs:id="rId5"'), image("")],
  [GROUPED_VML, image("")],
  inBoxes(wrapped("A")),
  inBoxes(VML_LAST),
  [image(' hidden="0" descr="A"'), described("A")],
  [image(' hidden="false" descr="A"'), described("A")],
  [image(' hidden="False" descr="A"'), described("A")],
  [
    image(
      ' descr="A"',
      WP,
      "inline",
      graphic(
        picture().replace(
          "<pic:blipFill>",
          '<pic:nvPicPr><pic:cNvPr id="0" name="p" hidden="0"/></pic:nvPicPr><pic:blipFill>',
        ),
      ),
    ),
    described("A"),
  ],
  [image(' descr="A" title="X"'), image(' descr="A" title="Y"')],
  [
    `<x:held xmlns:x="urn:example"><w:del w:id="1" w:author="a"><w:r>${described("A")}</w:r></w:del></x:held>`,
    "",
  ],
  [image(' hidden="1"', WP, "inline", UNPICTURED), ""],
  [vmlShape(' style="visibility:visible"', '<v:imagedata r:id="rId5"/>'), image("")],
  // A deleted or moved-away run shows no picture in either reading.
  ...["del", "moveFrom"].map((revision) =>
    inBoxes(
      VML_FIRST.replace(
        /<w:r>(.*?)<\/w:r>/,
        `<w:${revision} w:id="1" w:author="a"><w:r>$1</w:r></w:${revision}>`,
      ),
    ),
  ),
  [
    `<w:del w:id="1" w:author="a"><w:r>${described("B")}</w:r></w:del>${described("A")}`,
    described("A"),
  ],
  inBoxes(control(described("A"))),
  inBoxes(DELETED_MARK.replace('<w:del w:id="1" w:author="a"/>', "<w:b/>")),
  // Within one w:pict, mammoth keeps what was moved inside it ahead of what was not.
  inBoxes(`${vml(' r:id="rId5"')}${described("A")}`),
  [PAIRED, PAIRED],
  [
    described("A"),
    image(' descr="A"', WP, "inline", graphic(picture('r:embed="" rs:embed="rId5"'))),
  ],
  [`<w:object>${described("A")}</w:object>`, described("A")],
  both(
    `<w:sdt><w:sdtContent><w:hyperlink r:id="rId7" xmlns:r="${R}"><w:r><w:t>x</w:t></w:r></w:hyperlink></w:sdtContent></w:sdt>`,
  ),
];

describe("hasAlternateImageDifference", () => {
  it("finds branches whose images mammoth would describe apart from Word", async () => {
    const found = await differences(APART);
    assert.deepEqual(
      found,
      found.map(() => true),
    );
  });

  it("passes branches describing the same images, or none mammoth reads", async () => {
    const found = await differences(ALIKE);
    assert.deepEqual(
      found,
      found.map(() => false),
    );
  });
});

describe("hasAlternateImageDifference on branches and nesting", () => {
  it("compares an alternate inside a branch by its fallback, and on its own", async () => {
    const inner = (choice: string, fallback: string): string => alternate(choice, fallback);
    const found = await differences([
      [described("A"), inner(described("A"), described("A"))],
      [inner(described("A"), described("A")), described("B")],
      [described("A"), inner(described("B"), described("A"))],
      [described("A"), inner(described("A"), described("B"))],
    ]);
    assert.deepEqual(found, [false, true, true, true]);
  });

  it("compares every choice and fallback, and counts a missing one as holding none", async () => {
    const branches = (...parts: [string, string][]): string =>
      `<mc:AlternateContent xmlns:mc="${MARKUP}">${parts.map(([kind, inside]) => `<mc:${kind}>${inside}</mc:${kind}>`).join("")}</mc:AlternateContent>`;
    const xmls = [
      branches(
        ["Choice", described("A")],
        ["Choice", described("B")],
        ["Fallback", described("A")],
      ),
      branches(
        ["Choice", described("A")],
        ["Fallback", described("A")],
        ["Fallback", described("B")],
      ),
      branches(["Choice", described("A")]),
      branches(["Fallback", described("A")]),
      branches(
        ["Choice", described("A")],
        ["Choice", described("A")],
        ["Fallback", described("A")],
      ),
      branches(["Choice", box("")]),
      // mammoth reads only the first fallback of an alternate inside a branch.
      `<mc:AlternateContent xmlns:mc="${MARKUP}"><mc:Choice>${described("A")}</mc:Choice><mc:Fallback>${branches(["Choice", described("A")], ["Fallback", described("A")], ["Fallback", described("A")])}</mc:Fallback></mc:AlternateContent>`,
    ].map(part);
    const found = await Promise.all(
      xmls.map(async (xml) => hasAlternateImageDifference(await readWordTree(xml))),
    );
    assert.deepEqual(found, [true, true, true, false, false, false, false]);
  });

  it("finds a difference in any alternate, and none in a part without one", async () => {
    const same = alternate(described("A"), described("A"));
    const apart = alternate(described("A"), described("B"));
    const xmls = [part(same + apart), part(apart + same), part(described("A"))];
    const found = await Promise.all(
      xmls.map(async (xml) => hasAlternateImageDifference(await readWordTree(xml))),
    );
    assert.deepEqual(found, [true, true, false]);
  });

  it("answers false for a tree that is not an element", () => {
    [null, undefined, "", 1, {}, { type: "text", value: "A" }].forEach((tree) =>
      assert.equal(hasAlternateImageDifference(tree), false),
    );
  });
});

describe("hasAlternateImageDifference on shape templates", () => {
  const template = (inside: string): string =>
    `<w:p><w:r><w:pict><v:shapetype xmlns:v="${VML}" xmlns:r="${R}" id="Photo"${inside}</w:pict></w:r></w:p>`;
  const document = (templates: string, choice: string, fallback: string): string =>
    `<w:document xmlns:w="${MAIN}"><w:body>${templates}<w:p><w:r>${alternate(choice, fallback)}</w:r></w:p></w:body></w:document>`;
  const typed = vml(' r:id="rId5"', 'v:shape type="#Photo"');
  const filled = vmlShape(' type="Photo" alt="A"', "");

  it("finds a shape taking a picture or a description from its template", async () => {
    const cases: [string, string, string, boolean][] = [
      [template(' alt="A"/>'), image(""), typed, true],
      [template("/>"), image(""), typed, false],
      [template(' alt="A"/>'), "", vmlShape(' type="#Photo"', ""), false],
      [template('><v:fill type="frame" r:id="rId5"/></v:shapetype>'), "", filled, true],
      [template('><v:stroke weight="1pt"/></v:shapetype>'), "", filled, false],
      [template(' alt="A"/>'), image(""), typed.replace("#Photo", "#Other"), false],
      [
        template(' alt="A"/>'),
        "",
        `<w:del w:id="1" w:author="a"><w:r>${typed}</w:r></w:del>`,
        false,
      ],
      [
        template('><v:fill r:id="rId5"/></v:shapetype>').replace(' id="Photo"', ""),
        "",
        vmlShape("", ""),
        false,
      ],
      [
        template('><v:fill r:id="rId5"/></v:shapetype>'),
        "",
        '<x:held xmlns:x="urn:example" type="#Photo"/>',
        false,
      ],
    ];
    const found = await Promise.all(
      cases.map(async ([templates, choice, fallback]) =>
        hasAlternateImageDifference(await readWordTree(document(templates, choice, fallback))),
      ),
    );
    assert.deepEqual(
      found,
      cases.map(([, , , expected]) => expected),
    );
  });
});

const IMAGES = {
  "word/_rels/document.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId5" Type="${R}/image" Target="media/p.png"/></Relationships>`,
  "word/media/p.png": "png",
};
const body = (choice: string, fallback: string): string =>
  `<w:p><w:r><w:t>本文</w:t></w:r><w:r>${alternate(choice, fallback)}</w:r></w:p>`;

const READ_ALIKE: [string, string][] = [
  // A hidden picture in dropped content hides nothing that is shown.
  inBoxes(besideHidden(inRevision("del"))),
  inBoxes(besideHidden(inRevision("moveFrom"))),
  inBoxes(besideHidden(inDeletedRow)),
  [described("A"), described("A")],
  inBoxes(inPicture("A")),
  inBoxes(control(described("A"))),
  inBoxes(
    VML_FIRST.replace(/<w:r>(.*?)<\/w:r>/, '<w:del w:id="1" w:author="a"><w:r>$1</w:r></w:del>'),
  ),
];

const APART_ALTERNATE = alternate(described("A"), vml(' r:id="rId5"'));
const DELETED_ROW = (properties: string): string =>
  `<w:tbl><w:tr><w:trPr>${properties}</w:trPr><w:tc><w:p><w:r>${APART_ALTERNATE}</w:r></w:p></w:tc></w:tr></w:tbl>`;
// Alternates inside content mammoth drops, and the live forms of the same content.
const DROPPED: [string, boolean][] = [
  [`<w:p><w:del w:id="1" w:author="a"><w:r>${APART_ALTERNATE}</w:r></w:del></w:p>`, false],
  [
    `<w:p><w:moveFrom w:id="1" w:author="a"><w:r>${APART_ALTERNATE}</w:r></w:moveFrom></w:p>`,
    false,
  ],
  [DELETED_ROW('<w:del w:id="1" w:author="a"/>'), false],
  [`<w:p><w:ins w:id="1" w:author="a"><w:r>${APART_ALTERNATE}</w:r></w:ins></w:p>`, true],
  [DELETED_ROW("<w:cantSplit/>"), true],
];

describe("hasAlternateImageDifference on dropped content", () => {
  it("skips alternates in deletions, moved-away runs and deleted rows", async () => {
    const found = await Promise.all(
      DROPPED.map(async ([inside]) =>
        hasAlternateImageDifference(
          await readWordTree(
            `<w:document xmlns:w="${MAIN}"><w:body>${inside}</w:body></w:document>`,
          ),
        ),
      ),
    );
    assert.deepEqual(
      found,
      DROPPED.map(([, expected]) => expected),
    );
  });

  it("reads a file whose differing alternate sits only in dropped content", async () => {
    await inFolder(async (folder) => {
      for (const [inside, refused] of DROPPED) {
        const path = await wordWith(
          folder,
          `<w:p><w:r><w:t>本文</w:t></w:r></w:p>${inside}`,
          IMAGES,
        );
        if (refused)
          await assert.rejects(readDocument(path), (error: Error) =>
            error.message.includes(ALTERNATE_STRUCTURE_MESSAGE),
          );
        else assert.match((await readDocument(path)).text, /本文/);
      }
    });
  });
});

describe("readDocument on images in alternate content", () => {
  it("refuses a file whose two branches describe an image apart", async () => {
    await inFolder(async (folder) => {
      const path = await wordWith(folder, body(described("A"), described("B")), IMAGES);
      await assert.rejects(readDocument(path), (error: Error) =>
        error.message.includes(ALTERNATE_STRUCTURE_MESSAGE),
      );
    });
  });

  it("never finds a VML image's title in mammoth's reading, but finds a drawing's", async () => {
    await inFolder(async (folder) => {
      const layouts = await Promise.all(
        [vml(' r:id="rId5" o:title="B"'), described("B")].map(async (image) => {
          const path = await wordWith(
            folder,
            `<w:p><w:r><w:t>本文</w:t></w:r><w:r>${image}</w:r></w:p>`,
            IMAGES,
          );
          return (await readDocument(path)).layout ?? "";
        }),
      );
      assert.deepEqual(
        layouts.map((layout) => layout.includes('alt="B"')),
        [false, true],
      );
    });
  });

  it("reads a file whose two branches describe it alike, in text boxes too", async () => {
    await inFolder(async (folder) => {
      for (const [choice, fallback] of READ_ALIKE) {
        const path = await wordWith(folder, body(choice ?? "", fallback ?? ""), IMAGES);
        const reading = await readDocument(path);
        assert.equal(reading.text, "本文");
        assert.match(reading.layout ?? "", /alt="A"/);
      }
    });
  });

  it("refuses a text box whose fallback picture names no file, or moves a picture", async () => {
    await inFolder(async (folder) => {
      for (const [choice, fallback] of [
        [framedBox(inPicture("A")), vmlBox(UNFILED)],
        inBoxes(VML_FIRST),
      ]) {
        const path = await wordWith(folder, body(choice ?? "", fallback ?? ""), IMAGES);
        await assert.rejects(readDocument(path), (error: Error) =>
          error.message.includes(ALTERNATE_STRUCTURE_MESSAGE),
        );
      }
    });
  });
});
