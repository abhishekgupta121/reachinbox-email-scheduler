import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ComposeDialog } from "../components/dashboard/compose-dialog";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe("ComposeDialog", () => {
  it("validates required fields and updates recipient preview pills", async () => {
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <ComposeDialog
          open
          onOpenChange={() => undefined}
          senders={[
            {
              id: "sender-1",
              email: "sender@example.com",
              name: "Sender",
              smtpHost: null,
              smtpPort: null,
              smtpUser: null,
              hasSmtpPassword: false,
              hourlyLimit: 200,
              minimumDelay: 2000,
              createdAt: "2026-11-24T00:00:00.000Z",
            },
          ]}
        />
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /^Send/i }));
    await waitFor(() => {
      expect(screen.getByText("Subject is required")).toBeTruthy();
      expect(screen.getByText("Email body is required")).toBeTruthy();
    });

    const recipientInput = screen.getByPlaceholderText(/recipient@example.com/i);
    fireEvent.change(recipientInput, {
      target: { value: "a@example.com, A@example.com, broken@, b@example.com" },
    });

    expect(screen.getByText("a@example.com")).toBeTruthy();
    expect(screen.getByText("b@example.com")).toBeTruthy();
    expect(screen.getByText(/Invalid \(1\): broken@/i)).toBeTruthy();
    expect((screen.getByPlaceholderText(/Add another email/i) as HTMLInputElement).value).toBe("");

    const attachInput = document.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    const pdf = new File(["%PDF-1.4"], "resume.pdf", { type: "application/pdf" });
    Object.defineProperty(pdf, "arrayBuffer", {
      value: async () => new TextEncoder().encode("%PDF-1.4").buffer,
    });
    fireEvent.change(attachInput, { target: { files: [pdf] } });
    await waitFor(() => {
      expect(screen.getByText("resume.pdf")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    expect(screen.queryByText("a@example.com")).toBeNull();
  });
});
