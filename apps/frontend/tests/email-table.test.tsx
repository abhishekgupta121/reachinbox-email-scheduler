import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { EmailTable } from "../components/dashboard/email-table";

describe("EmailTable", () => {
  it("shows the empty state", () => {
    render(
      <EmailTable
        rows={[]}
        mode="scheduled"
        loading={false}
        error={false}
        page={1}
        pageSize={20}
        total={0}
        onPage={() => undefined}
      />,
    );
    expect(screen.getByText("No emails yet")).toBeTruthy();
  });

  it("shows the loading skeleton", () => {
    const { container } = render(
      <EmailTable
        rows={[]}
        mode="sent"
        loading
        error={false}
        page={1}
        pageSize={20}
        total={0}
        onPage={() => undefined}
      />,
    );
    expect(container.querySelectorAll(".animate-pulse").length).toBeGreaterThan(0);
  });

  it("shows the error state", () => {
    render(
      <EmailTable
        rows={[]}
        mode="scheduled"
        loading={false}
        error
        page={1}
        pageSize={20}
        total={0}
        onPage={() => undefined}
      />,
    );
    expect(screen.getByText(/could not be loaded/i)).toBeTruthy();
  });

  it("renders a scheduled row with campaign name and supports delete", () => {
    const onSelect = vi.fn();
    const onDelete = vi.fn();
    render(
      <EmailTable
        rows={[
          {
            id: "1",
            recipient: "grace@example.com",
            subject: "Compiler Invite",
            campaignSubject: "Spring Outreach",
            status: "SCHEDULED",
            scheduledAt: "2027-01-01T12:00:00.000Z",
          },
        ]}
        mode="scheduled"
        loading={false}
        error={false}
        page={1}
        pageSize={20}
        total={1}
        onPage={() => undefined}
        onSelect={onSelect}
        onDelete={onDelete}
      />,
    );
    expect(screen.getByText(/grace@example.com/)).toBeTruthy();
    expect(screen.getByText(/Spring Outreach/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Delete email to grace@example.com/i }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(/grace@example.com/));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("renders a sent row with preview link", () => {
    render(
      <EmailTable
        rows={[
          {
            id: "1",
            recipient: "ada@example.com",
            subject: "Hello",
            status: "SENT",
            senderEmail: "from@example.com",
            sentAt: "2027-01-01T00:00:00.000Z",
            previewUrl: "https://ethereal.email/message/1",
          },
        ]}
        mode="sent"
        loading={false}
        error={false}
        page={1}
        pageSize={20}
        total={1}
        onPage={() => undefined}
      />,
    );
    expect(screen.getByText(/ada@example.com/)).toBeTruthy();
    expect(screen.getByText("Hello")).toBeTruthy();
    expect(screen.getByText(/from@example.com/)).toBeTruthy();
    expect(screen.getByText("Preview")).toBeTruthy();
  });
});
