import type { Meta, StoryObj } from "storybook-solidjs-vite";
import Topbar from "../topbar";

const meta = {
  title: "Desktop/Topbar",
  component: Topbar,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof Topbar>;

export default meta;
export const Default: StoryObj<typeof meta> = {};
