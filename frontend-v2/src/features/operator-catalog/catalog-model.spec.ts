import { describe, expect, it } from "vitest";
import type { OperatorMetadata } from "@texera-v2/protocol";
import { sampleMetadata } from "../test-fixtures";
import { buildCatalog } from "./catalog-model";

const paths = (cats: ReturnType<typeof buildCatalog>) => cats.map(c => c.path.join(" › "));
const types = (cats: ReturnType<typeof buildCatalog>) => cats.flatMap(c => c.operators.map(o => o.operatorType));

describe("buildCatalog", () => {
  it("follows the group tree depth-first and drops empty groups", () => {
    const cats = buildCatalog(sampleMetadata(), "");
    expect(paths(cats)).toEqual([
      "Data Input",
      "Data Cleaning",
      "Data Cleaning › Join",
      "Data Cleaning › Aggregate",
      "Data Cleaning › Sort",
      "Visualization › Basic",
    ]);
  });

  it("puts each operator under its operatorGroupName, in metadata order", () => {
    const cats = buildCatalog(sampleMetadata(), "");
    expect(cats.find(c => c.group === "Data Cleaning")?.operators.map(o => o.operatorType)).toEqual([
      "Projection",
      "Filter",
    ]);
    expect(types(cats)).toHaveLength(7);
  });

  it("keeps the full path for nested groups", () => {
    const join = buildCatalog(sampleMetadata(), "").find(c => c.group === "Join");
    expect(join?.path).toEqual(["Data Cleaning", "Join"]);
  });

  it("searches name, operator type and description case-insensitively", () => {
    const md = sampleMetadata();
    expect(types(buildCatalog(md, "hash"))).toEqual(["HashJoin"]); // name
    expect(types(buildCatalog(md, "CSVFILESCAN"))).toEqual(["CSVFileScan"]); // type, any case
    expect(types(buildCatalog(md, "keeps or drops"))).toEqual(["Projection"]); // description
  });

  it("trims the query and drops groups that end up empty", () => {
    const cats = buildCatalog(sampleMetadata(), "  bar chart  ");
    expect(paths(cats)).toEqual(["Visualization › Basic"]);
    expect(types(cats)).toEqual(["BarChart"]);
  });

  it("returns no groups when nothing matches", () => {
    expect(buildCatalog(sampleMetadata(), "zzz-no-such-operator")).toEqual([]);
  });

  it("appends operators whose group is missing from the tree", () => {
    const base = sampleMetadata();
    const md: OperatorMetadata = {
      ...base,
      operators: [
        ...base.operators,
        {
          ...base.operators[0]!,
          operatorType: "Orphan",
          additionalMetadata: { ...base.operators[0]!.additionalMetadata, operatorGroupName: "Lost" },
        },
      ],
    };
    const cats = buildCatalog(md, "");
    expect(cats.at(-1)).toMatchObject({ group: "Lost", path: ["Lost"] });
    expect(cats.at(-1)?.operators.map(o => o.operatorType)).toEqual(["Orphan"]);
  });

  it("tolerates null and missing children in the group tree", () => {
    const md: OperatorMetadata = {
      operators: sampleMetadata().operators.filter(o => o.operatorType === "CSVFileScan"),
      groups: [{ groupName: "Data Input", children: null }, { groupName: "Empty" }],
    };
    expect(paths(buildCatalog(md, ""))).toEqual(["Data Input"]);
  });
});
