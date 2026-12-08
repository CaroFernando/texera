// Mock data for the unwired UX prototype. Shapes loosely follow ideas/wip/texera-v2-collab-agent/03 and 05.

export type Category = "source" | "clean" | "transform" | "aggregate" | "visualize" | "ml" | "code";

export type Actor = {
  id: string;
  name: string;
  kind: "human" | "agent";
  color: string;
  initials: string;
};

export type Annotation = {
  id: string;
  by: string; // actor id
  text: string;
  proposalId?: string;
};

export type OpNode = {
  id: string;
  type: string; // operator type key in CATALOG
  label: string;
  x: number;
  y: number;
  props: Record<string, string>;
  rows?: { in: number; out: number };
  status?: "idle" | "running" | "done" | "error";
  viewResult?: boolean; // Texera "view result" toggle
  markedForReuse?: boolean; // Texera result cache
  cacheValid?: boolean;
  annotations: Annotation[];
};

export type Link = { id: string; source: string; target: string };

export type Part =
  | { t: "text"; v: string }
  | { t: "mention"; id: string }
  | { t: "op"; id: string };

export type Msg = {
  id: string;
  author: string;
  at: string; // display time
  parts: Part[];
  anchor?: string; // operator id when the message belongs to an operator thread
  threadOf?: string; // root message id when the message is a reply in a (non-operator) thread
  alsoToChannel?: boolean; // thread reply also shown in the channel (Slack)
  kind: "msg" | "event" | "proposal" | "work";
  steps?: { label: string; op?: string; state: "todo" | "doing" | "done" }[]; // kind "work": the agent's live plan
  proposalId?: string;
  about?: string[]; // operator ids selected when sent
  streaming?: boolean;
  ops?: string[]; // events: operators touched
};

export type Change =
  | { kind: "add"; node: OpNode; rationale: string }
  | { kind: "modify"; nodeId: string; props: Record<string, string>; rationale: string };

export type Proposal = {
  id: string;
  by: string;
  status: "pending" | "accepted" | "rejected";
  summary: string;
  changes: Change[];
  linksAdd: Link[];
  linksRemove: string[];
  locks: string[];
};

export const ACTORS: Record<string, Actor> = {
  me: { id: "me", name: "You", kind: "human", color: "#b9805a", initials: "FC" },
  ana: { id: "ana", name: "Ana Ruiz", kind: "human", color: "#a8687d", initials: "AR" },
  ben: { id: "ben", name: "Ben Okafor", kind: "human", color: "#5d8a72", initials: "BO" },
  texera: { id: "texera", name: "Texera", kind: "agent", color: "#526f82", initials: "Tx" },
  tutor: { id: "tutor", name: "Stats Tutor", kind: "agent", color: "#7a74a0", initials: "ST" },
};

// Names and icons follow the current Texera operator catalog (icons copied from frontend/src/assets/operator_images).
export const CATALOG: Record<string, { name: string; category: Category; desc: string; icon: string }> = {
  csv: { name: "CSV File Scan", category: "source", desc: "Read a CSV file from a dataset", icon: "CSVFileScan" },
  filter: { name: "Filter", category: "clean", desc: "Keep rows matching a condition", icon: "Filter" },
  distinct: { name: "Distinct", category: "clean", desc: "Remove duplicate rows", icon: "Distinct" },
  projection: { name: "Projection", category: "transform", desc: "Keep or rename columns", icon: "Projection" },
  sort: { name: "Sort", category: "transform", desc: "Order rows by columns", icon: "Sort" },
  join: { name: "Hash Join", category: "transform", desc: "Combine two tables on a key", icon: "HashJoin" },
  aggregate: { name: "Aggregate", category: "aggregate", desc: "Summaries per group", icon: "Aggregate" },
  bar: { name: "Bar Chart", category: "visualize", desc: "Compare values across groups", icon: "BarChart" },
  scatter: { name: "Scatter Plot", category: "visualize", desc: "Relationship of two numbers", icon: "Scatterplot" },
  linreg: { name: "Linear Regression", category: "ml", desc: "Fit a line to predict a number", icon: "SklearnLinearRegression" },
  udf: { name: "Python UDF", category: "code", desc: "Custom Python code per row/table", icon: "PythonUDFV2" },
};

export const CATEGORY_LABEL: Record<Category, string> = {
  source: "Data sources",
  clean: "Clean",
  transform: "Transform",
  aggregate: "Aggregate",
  visualize: "Visualize",
  ml: "Machine learning",
  code: "Code",
};

export const INITIAL_NODES: OpNode[] = [
  {
    id: "csv-1",
    type: "csv",
    label: "students_2025.csv",
    x: 60,
    y: 200,
    props: { file: "/datasets/learning-lab/students/v3/students_2025.csv", header: "true" },
    rows: { in: 0, out: 1204 },
    status: "done",
    annotations: [],
  },
  {
    id: "filter-1",
    type: "filter",
    label: "Attendance ≥ 60%",
    x: 280,
    y: 200,
    props: { condition: "attendance >= 0.6" },
    rows: { in: 1204, out: 861 },
    status: "done",
    annotations: [
      {
        id: "an-1",
        by: "ana",
        text: "Low-attendance students skew the averages; the course policy drops them from grading.",
      },
    ],
  },
  {
    id: "agg-1",
    type: "aggregate",
    label: "Avg score by major",
    x: 500,
    y: 200,
    props: { groupBy: "major", aggregate: "avg(final_score) as avg_score, count(*) as n" },
    markedForReuse: true,
    cacheValid: true,
    rows: { in: 861, out: 9 },
    status: "done",
    annotations: [],
  },
  {
    id: "bar-1",
    type: "bar",
    label: "Scores per major",
    x: 720,
    y: 200,
    props: { x: "major", y: "avg_score", title: "Average final score" },
    viewResult: true,
    rows: { in: 9, out: 9 },
    status: "done",
    annotations: [],
  },
];

export const INITIAL_LINKS: Link[] = [
  { id: "l1", source: "csv-1", target: "filter-1" },
  { id: "l2", source: "filter-1", target: "agg-1" },
  { id: "l3", source: "agg-1", target: "bar-1" },
];

const T = (v: string): Part => ({ t: "text", v });

export const INITIAL_MESSAGES: Msg[] = [
  {
    id: "m1",
    kind: "event",
    author: "ana",
    at: "09:12",
    parts: [T("loaded "), { t: "op", id: "csv-1" }, T(" (1,204 rows)")],
    ops: ["csv-1"],
  },
  {
    id: "m2",
    kind: "msg",
    author: "ana",
    at: "09:14",
    parts: [T("I filtered out low attendance like we agreed in lab meeting. Chart looks reasonable now.")],
  },
  {
    id: "m3",
    kind: "event",
    author: "ana",
    at: "09:15",
    parts: [T("changed "), { t: "op", id: "filter-1" }, T(" condition to attendance >= 0.6")],
    ops: ["filter-1"],
  },
  {
    id: "m4",
    kind: "msg",
    author: "ben",
    at: "09:21",
    anchor: "filter-1",
    parts: [
      T("Wait, does this also drop the transfer students? They have no attendance recorded for the first term."),
    ],
  },
  {
    id: "m5",
    kind: "msg",
    author: "ben",
    at: "09:22",
    anchor: "filter-1",
    parts: [{ t: "mention", id: "texera" }, T(" how many rows does this filter remove, and why?")],
  },
  {
    id: "m6",
    kind: "msg",
    author: "texera",
    at: "09:22",
    anchor: "filter-1",
    parts: [
      { t: "op", id: "filter-1" },
      T(
        " removes 343 of 1,204 rows. 212 of them have attendance below 0.6. The other 131 have an empty attendance value: those are the transfer students Ben mentioned. An empty value fails the comparison, so they are dropped too. If you want to keep them, filter only on rows where attendance is present."
      ),
    ],
  },
];

/** Canned proposals the simulated agent hands out, in order. */
export function cannedProposals(): Proposal[] {
  return [
    {
      id: "p1",
      by: "texera",
      status: "pending",
      summary: "Keep transfer students and sort majors by average score",
      changes: [
        {
          kind: "modify",
          nodeId: "filter-1",
          props: { condition: "attendance IS NULL OR attendance >= 0.6" },
          rationale:
            "Transfer students have no attendance yet; treating empty as 'keep' stops 131 valid rows being dropped.",
        },
        {
          kind: "add",
          node: {
            id: "sort-1",
            type: "sort",
            label: "Highest average first",
            x: 610,
            y: 360,
            props: { by: "avg_score DESC" },
            annotations: [],
          },
          rationale: "Ordering majors by their average makes the chart read from best to worst.",
        },
      ],
      linksAdd: [
        { id: "l4", source: "agg-1", target: "sort-1" },
        { id: "l5", source: "sort-1", target: "bar-1" },
      ],
      linksRemove: ["l3"],
      locks: ["filter-1"],
    },
    {
      id: "p2",
      by: "texera",
      status: "pending",
      summary: "Add a scatter plot of attendance vs. final score",
      changes: [
        {
          kind: "add",
          node: {
            id: "scatter-1",
            type: "scatter",
            label: "Attendance vs score",
            x: 500,
            y: 380,
            props: { x: "attendance", y: "final_score", color: "major" },
            annotations: [],
          },
          rationale:
            "A native Scatter Plot shows the attendance/score relationship directly, so no Python code is needed.",
        },
      ],
      linksAdd: [{ id: "l6", source: "filter-1", target: "scatter-1" }],
      linksRemove: [],
      locks: [],
    },
  ];
}

export const SAMPLE_ROWS: Record<string, Record<string, string | number>[]> = {
  "csv-1": [
    { student_id: "S0012", major: "Biology", attendance: 0.92, final_score: 88 },
    { student_id: "S0013", major: "Physics", attendance: 0.41, final_score: 61 },
    { student_id: "S0014", major: "History", attendance: "", final_score: 79 },
    { student_id: "S0015", major: "CS", attendance: 0.77, final_score: 91 },
    { student_id: "S0016", major: "Economics", attendance: 0.66, final_score: 73 },
  ],
  "filter-1": [
    { student_id: "S0012", major: "Biology", attendance: 0.92, final_score: 88 },
    { student_id: "S0015", major: "CS", attendance: 0.77, final_score: 91 },
    { student_id: "S0016", major: "Economics", attendance: 0.66, final_score: 73 },
  ],
  "agg-1": [
    { major: "CS", avg_score: 84.2, n: 141 },
    { major: "Biology", avg_score: 81.7, n: 118 },
    { major: "Physics", avg_score: 78.9, n: 77 },
    { major: "Economics", avg_score: 74.3, n: 102 },
    { major: "History", avg_score: 72.8, n: 64 },
  ],
};
