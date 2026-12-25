import { describe, expect, it } from "vitest";
import { requestErrorMessage } from "../request-error-message";

describe("requestErrorMessage", () => {
  it("keeps the sentence our own code wrote", () => {
    expect(requestErrorMessage(new Error("Ticket already used"), "Fallback")).toBe("Ticket already used");
  });

  it("uses the page's wording for the browser's own technical errors", () => {
    expect(requestErrorMessage(new TypeError("Load failed"), "Fallback")).toBe("Fallback");
    expect(requestErrorMessage(new DOMException("The request is not allowed by the user agent", "NotAllowedError"), "Fallback")).toBe("Fallback");
    expect(requestErrorMessage("text", "Fallback")).toBe("Fallback");
  });
});
