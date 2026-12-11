import { describe, expect, it } from "vitest";
import type { OperatorMetadata } from "@texera-v2/protocol";
import { groupCategories, operatorCategories } from "./operator-category";

const groups = [
  { groupName: "Data Input", children: null },
  {
    groupName: "Data Cleaning",
    children: [
      { groupName: "Sort", children: null },
      { groupName: "Aggregate", children: null },
    ],
  },
  { groupName: "Visualization", children: [{ groupName: "Statistical", children: null }] },
  {
    groupName: "Machine Learning",
    children: [{ groupName: "Sklearn", children: [{ groupName: "Sklearn Training" }] }],
  },
  { groupName: "Mystery", children: null },
];

describe("operator categories", () => {
  it("maps groups, inheriting the nearest ancestor's category", () => {
    const m = groupCategories(groups);
    expect(m.get("Data Input")).toBe("source");
    expect(m.get("Data Cleaning")).toBe("clean");
    expect(m.get("Sort")).toBe("transform");
    expect(m.get("Aggregate")).toBe("aggregate");
    expect(m.get("Statistical")).toBe("visualize");
    expect(m.get("Sklearn Training")).toBe("ml");
    expect(m.has("Mystery")).toBe(false);
  });

  it("maps operator types through their group", () => {
    const op = (operatorType: string, operatorGroupName: string) =>
      ({ operatorType, additionalMetadata: { operatorGroupName } }) as OperatorMetadata["operators"][number];
    const metadata = {
      groups,
      operators: [op("CSVFileScan", "Data Input"), op("Histogram", "Statistical"), op("Odd", "Mystery")],
    } as OperatorMetadata;
    expect(operatorCategories(metadata)).toEqual({ CSVFileScan: "source", Histogram: "visualize" });
    expect(operatorCategories(undefined)).toEqual({});
  });
});
