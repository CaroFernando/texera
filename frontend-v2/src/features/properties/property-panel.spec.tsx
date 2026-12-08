import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  EMPTY_WORKFLOW_CONTENT,
  addOperator,
  newOperatorFromSchema,
  newOperatorId,
  patchOperatorProperties,
  readOperator,
  workflowToYDoc,
  type OperatorSchema,
} from "@texera-v2/protocol";
import { describe, expect, it } from "vitest";
import type * as Y from "yjs";
import { sampleMetadata } from "../test-fixtures";
import { PropertyPanel } from "./PropertyPanel";

const ORIGIN = { tag: "local-user" };
const REMOTE = { tag: "remote-peer" };
const md = sampleMetadata();
const schemaOf = (type: string): OperatorSchema => md.operators.find(o => o.operatorType === type)!;
// rjsf marks required fields with a trailing "*" in the label.
const FILE_LABEL = /^File\s*\*?$/;
const CSV_ID = newOperatorId("CSVFileScan", "u1");

function docWithCsv(): Y.Doc {
  const doc = workflowToYDoc(structuredClone(EMPTY_WORKFLOW_CONTENT));
  addOperator(doc, newOperatorFromSchema(schemaOf("CSVFileScan"), "u1"), { x: 0, y: 0 });
  return doc;
}

function renderPanel(doc: Y.Doc, props: Partial<Parameters<typeof PropertyPanel>[0]> = {}) {
  return render(
    <PropertyPanel doc={doc} operatorID={CSV_ID} schema={schemaOf("CSVFileScan")} origin={ORIGIN} {...props} />,
  );
}

describe("PropertyPanel", () => {
  it("renders the operator's fields with their titles, in propertyOrder", () => {
    renderPanel(docWithCsv());
    expect(screen.getByLabelText(FILE_LABEL)).toBeInTheDocument();
    expect(screen.getByLabelText(/File Encoding/)).toBeInTheDocument();
    // rjsf v6 selects use option indexes as values; check the selected option's label instead.
    expect((screen.getByLabelText(/File Encoding/) as HTMLSelectElement).selectedOptions[0]?.textContent).toBe("UTF_8");
    expect(screen.getByDisplayValue("CSV File Scan")).toBeInTheDocument(); // display name
    expect(screen.getByText("Scan data from a CSV file")).toBeInTheDocument();
  });

  it("writes a typed value into the doc after the debounce", async () => {
    const doc = docWithCsv();
    renderPanel(doc);
    const user = userEvent.setup();

    await user.type(screen.getByLabelText(FILE_LABEL), "data.csv");

    await waitFor(() => expect(readOperator(doc, CSV_ID)?.operatorProperties.fileName).toBe("data.csv"));
  });

  it("writes only the changed keys, leaving the others untouched", async () => {
    const doc = docWithCsv();
    renderPanel(doc);
    const user = userEvent.setup();

    await user.type(screen.getByLabelText(FILE_LABEL), "x.csv");

    await waitFor(() => expect(readOperator(doc, CSV_ID)?.operatorProperties.fileName).toBe("x.csv"));
    expect(readOperator(doc, CSV_ID)?.operatorProperties.fileEncoding).toBe("UTF_8");
  });

  it("writes the display name on blur", async () => {
    const doc = docWithCsv();
    renderPanel(doc);
    const user = userEvent.setup();
    const name = screen.getByLabelText("Display name");

    await user.clear(name);
    await user.type(name, "Scan A");
    await user.tab();

    expect(readOperator(doc, CSV_ID)?.customDisplayName).toBe("Scan A");
  });

  it("ignores a blank display name", async () => {
    const doc = docWithCsv();
    renderPanel(doc);
    const user = userEvent.setup();
    const name = screen.getByLabelText("Display name");

    await user.clear(name);
    await user.tab();

    expect(readOperator(doc, CSV_ID)?.customDisplayName).toBe("CSV File Scan");
  });

  it("shows a remote edit in the form", async () => {
    const doc = docWithCsv();
    renderPanel(doc);

    act(() => patchOperatorProperties(doc, CSV_ID, { fileName: "remote.csv" }, [], REMOTE));

    expect(await screen.findByDisplayValue("remote.csv")).toBeInTheDocument();
  });

  it("writes pending edits when unmounted before the debounce ends", async () => {
    const doc = docWithCsv();
    const { unmount } = renderPanel(doc);
    const user = userEvent.setup();

    await user.type(screen.getByLabelText(FILE_LABEL), "late.csv");
    unmount();

    expect(readOperator(doc, CSV_ID)?.operatorProperties.fileName).toBe("late.csv");
  });

  it("disables every input when read-only", () => {
    renderPanel(docWithCsv(), { readOnly: true });
    expect(screen.getByLabelText(FILE_LABEL)).toBeDisabled();
    expect(screen.getByLabelText(/File Encoding/)).toBeDisabled();
    expect(screen.getByLabelText("Display name")).toBeDisabled();
  });

  it("says so when the operator is no longer in the workflow", () => {
    render(
      <PropertyPanel doc={docWithCsv()} operatorID="missing-op" schema={schemaOf("CSVFileScan")} origin={ORIGIN} />,
    );
    expect(screen.getByText("This operator is no longer in the workflow.")).toBeInTheDocument();
  });

  it("says so when the operator type is not in the catalog", () => {
    renderPanel(docWithCsv(), { schema: undefined });
    expect(screen.getByText("This operator type isn't available")).toBeInTheDocument();
  });

  it("calls onClose from the close button", async () => {
    const closed: string[] = [];
    renderPanel(docWithCsv(), { onClose: () => closed.push("closed") });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Close properties" }));
    expect(closed).toEqual(["closed"]);
  });
});
