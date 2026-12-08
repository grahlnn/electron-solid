import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { WindowStateBoundary } from "../desktop/window-state";
import Topbar from "../ui/topbar";

const meta = {
  title: "Desktop/Topbar",
  component: Topbar,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof Topbar>;

export default meta;
export const Default: StoryObj<typeof meta> = {
  args: { commands: [{ label: "About Inka", run: () => {} }] },
  render: (args) => (
    <WindowStateBoundary>
      <Topbar {...args} />
    </WindowStateBoundary>
  ),
};
