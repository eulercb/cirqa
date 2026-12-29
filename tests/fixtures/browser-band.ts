import { SimulatedBand } from "./band";
const band = new SimulatedBand();
Object.defineProperty(navigator, "bluetooth", {
  value: band,
  configurable: true,
});
Object.assign(window, { testBand: band });
