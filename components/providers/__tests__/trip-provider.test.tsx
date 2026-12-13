import React, { act } from "react";
import { beforeAll, describe, expect, it } from "vitest";
import { installTestDom, type TestDocument } from "@/components/shared/__tests__/render-test-dom";
import { TripProvider, useTrip, type TripStop } from "../trip";

let document: TestDocument;
let createRoot: typeof import("react-dom/client").createRoot;

beforeAll(async () => {
  document = installTestDom();
  ({ createRoot } = await import("react-dom/client"));
});

const stopA: TripStop = { id: "a", lat: 3.1, lng: 101.6, label: "Stop A", source: "vendor" };
const stopB: TripStop = { id: "b", lat: 3.2, lng: 101.7, label: "Stop B", source: "vendor" };

describe("TripProvider.move", () => {
  it("ignores out-of-bounds from or to indexes without corrupting stops", async () => {
    let trip!: ReturnType<typeof useTrip>;
    function Probe() {
      trip = useTrip();
      return null;
    }

    const container = document.createElement("div");
    const root = createRoot(container as unknown as Element);
    await act(async () => root.render(<TripProvider><Probe /></TripProvider>));

    await act(async () => {
      trip.setStops([stopA, stopB]);
    });
    expect(trip.stops.map((stop) => stop.id)).toEqual(["a", "b"]);

    await act(async () => {
      trip.move(-1, 0);
      trip.move(5, 0);
      trip.move(0, -1);
      trip.move(0, 5);
    });
    expect(trip.stops).toEqual([stopA, stopB]);

    await act(async () => {
      trip.move(1, 0);
    });
    expect(trip.stops.map((stop) => stop.id)).toEqual(["b", "a"]);

    await act(async () => root.unmount());
  });
});
