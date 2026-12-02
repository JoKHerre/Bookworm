import { describe, expect, it } from "vitest";
import {
  createNoteBody,
  updateNoteBody,
  NOTE_CONTENT_MAX_LENGTH,
  NOTE_REFERENCE_MAX_LENGTH,
} from "./notes";

const bookKey = "/works/OL1W";

describe.each([
  [
    "create",
    (fields: object) => createNoteBody.safeParse({ bookKey, ...fields }),
  ],
  ["update", (fields: object) => updateNoteBody.safeParse(fields)],
] as const)("%s note validation", (_name, parse) => {
  it.each([
    ["content", " \t\n", "Enter a note."],
    [
      "content",
      "😀".repeat(NOTE_CONTENT_MAX_LENGTH + 1),
      "Your note exceeds the character limit.",
    ],
    [
      "reference",
      "😀".repeat(NOTE_REFERENCE_MAX_LENGTH + 1),
      "Your reference exceeds the character limit.",
    ],
    ["content", "bad\0text", "Your note contains unsupported characters."],
    [
      "reference",
      "bad\0text",
      "Your reference contains unsupported characters.",
    ],
    ["reference", " \t", "Enter a reference."],
  ])("reports the error on %s", (field, value, message) => {
    const result = parse({ content: "A thought", [field]: value });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]).toMatchObject({ path: [field], message });
    }
  });

  it("preserves formatting and accepts Unicode code points at both limits", () => {
    const fields = {
      content: " 😀\n" + "😀".repeat(NOTE_CONTENT_MAX_LENGTH - 3),
      reference: "😀".repeat(NOTE_REFERENCE_MAX_LENGTH),
    };
    const result = parse(fields);
    expect(result.success).toBe(true);
    if (result.success) expect(result.data).toMatchObject(fields);
  });

  it("accepts an omitted or null optional reference", () => {
    expect(parse({ content: "A thought" }).success).toBe(true);
    expect(parse({ content: "A thought", reference: null }).success).toBe(true);
  });
});
