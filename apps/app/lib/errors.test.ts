import { msg } from "@lingui/core/macro";
import { TRPCClientError } from "@trpc/client";
import { describe, expect, it } from "vitest";

import {
  getErrorMessage,
  getErrorStatus,
  isUnauthenticatedError,
} from "./errors";
import { i18n, translate, UiError } from "./i18n";

describe("getErrorStatus", () => {
  it("returns undefined for non-objects", () => {
    expect(getErrorStatus(null)).toBeUndefined();
    expect(getErrorStatus(undefined)).toBeUndefined();
    expect(getErrorStatus("string")).toBeUndefined();
    expect(getErrorStatus(123)).toBeUndefined();
  });

  it("extracts direct status property", () => {
    expect(getErrorStatus({ status: 401 })).toBe(401);
    expect(getErrorStatus({ status: 500 })).toBe(500);
  });

  it("ignores non-numeric status", () => {
    expect(getErrorStatus({ status: "401" })).toBeUndefined();
    expect(getErrorStatus({ status: null })).toBeUndefined();
  });

  it("extracts data.httpStatus from tRPC errors", () => {
    const error = TRPCClientError.from({
      error: {
        code: -32600,
        message: "Invalid input",
        data: { code: "BAD_REQUEST", httpStatus: 400 },
      },
    });

    expect(getErrorStatus(error)).toBe(400);
  });

  it("extracts meta.response.status when the response is not a tRPC error", () => {
    const error = TRPCClientError.from(
      new Error("Unable to transform response from server"),
      { meta: { response: { status: 500 } } },
    );

    expect(getErrorStatus(error)).toBe(500);
  });

  it("prefers the procedure's status over the batch status", () => {
    const error = TRPCClientError.from(
      {
        error: {
          code: -32001,
          message: "Unauthorized",
          data: { code: "UNAUTHORIZED", httpStatus: 401 },
        },
      },
      { meta: { response: { status: 207 } } },
    );

    expect(getErrorStatus(error)).toBe(401);
  });

  it("returns the nearest status in the cause chain", () => {
    const error = { cause: { status: 403, cause: { status: 401 } } };
    expect(getErrorStatus(error)).toBe(403);
  });

  it("handles deep cause chains", () => {
    const deep = { cause: { cause: { cause: { status: 500 } } } };
    expect(getErrorStatus(deep)).toBe(500);
  });

  it("handles circular cause references without stack overflow", () => {
    const circular: Record<string, unknown> = { status: undefined };
    circular.cause = circular;
    expect(getErrorStatus(circular)).toBeUndefined();
  });
});

describe("getErrorMessage", () => {
  it("extracts message from Error instances", () => {
    expect(getErrorMessage(new Error("Something broke"))).toBe(
      "Something broke",
    );
  });

  it("returns string errors directly", () => {
    expect(getErrorMessage("Direct error message")).toBe(
      "Direct error message",
    );
  });

  it("extracts statusText from Response-like objects", () => {
    expect(getErrorMessage({ statusText: "Not Found" })).toBe("Not Found");
  });

  it("keeps the app's own message translatable", () => {
    const message = msg`Something broke`;
    expect(getErrorMessage(new UiError(message))).toEqual(message);
  });

  it("returns fallback for unknown error shapes", () => {
    const text = (error: unknown) => translate(i18n, getErrorMessage(error));
    expect(text(null)).toBe("An unexpected error occurred");
    expect(text(undefined)).toBe("An unexpected error occurred");
    expect(text({})).toBe("An unexpected error occurred");
    expect(text({ statusText: {} })).toBe("An unexpected error occurred");
    expect(text({ statusText: "" })).toBe("An unexpected error occurred");
  });
});

describe("isUnauthenticatedError", () => {
  it("returns true for 401 status", () => {
    expect(isUnauthenticatedError({ status: 401 })).toBe(true);
  });

  it("returns false for 403 status (authorization, not authentication)", () => {
    expect(isUnauthenticatedError({ status: 403 })).toBe(false);
  });

  it("returns false for other status codes", () => {
    expect(isUnauthenticatedError({ status: 500 })).toBe(false);
    expect(isUnauthenticatedError({ status: 404 })).toBe(false);
  });

  it("returns false for non-error values", () => {
    expect(isUnauthenticatedError(null)).toBe(false);
    expect(isUnauthenticatedError("error")).toBe(false);
    expect(isUnauthenticatedError({})).toBe(false);
  });

  it("detects 401 in nested cause", () => {
    expect(isUnauthenticatedError({ cause: { status: 401 } })).toBe(true);
  });

  it("returns true for tRPC UNAUTHORIZED errors", () => {
    expect(
      isUnauthenticatedError({
        data: { code: "UNAUTHORIZED", httpStatus: 401 },
      }),
    ).toBe(true);
  });

  it("returns false for tRPC FORBIDDEN errors", () => {
    expect(
      isUnauthenticatedError({ data: { code: "FORBIDDEN", httpStatus: 403 } }),
    ).toBe(false);
  });
});
