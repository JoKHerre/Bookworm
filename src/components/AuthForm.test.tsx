import { vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import { renderWithProviders } from "../test/renderWithProviders";
import { AuthForm } from "./AuthForm";

async function fillAndSubmit(button: string) {
  await userEvent.type(screen.getByLabelText("Email"), "a@b.co");
  await userEvent.type(screen.getByLabelText("Password"), "password123");
  await userEvent.click(screen.getByRole("button", { name: button }));
}

describe("AuthForm", () => {
  it("TST-01-T-1 login form submits credentials", async () => {
    const { auth } = renderWithProviders(<AuthForm mode="login" />);
    await fillAndSubmit("Log in");
    expect(auth.login).toHaveBeenCalledWith({
      email: "a@b.co",
      password: "password123",
    });
    expect(auth.register).not.toHaveBeenCalled();
  });

  it("TST-01-T-1 register form submits", async () => {
    const { auth } = renderWithProviders(<AuthForm mode="register" />);
    await fillAndSubmit("Sign up");
    expect(auth.register).toHaveBeenCalledWith({
      email: "a@b.co",
      password: "password123",
    });
    expect(auth.login).not.toHaveBeenCalled();
  });

  it("TST-01-T-1 auth form shows server error", async () => {
    const { auth } = renderWithProviders(<AuthForm mode="login" />);
    vi.mocked(auth.login).mockRejectedValue(new Error("Invalid credentials"));
    await fillAndSubmit("Log in");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Invalid credentials",
    );
  });

  it("TST-01-T-1 auth form switches modes", async () => {
    renderWithProviders(
      <Routes>
        <Route path="/login" element={<AuthForm mode="login" />} />
        <Route path="/signup" element={<AuthForm mode="register" />} />
      </Routes>,
      { route: "/login" },
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Need an account? Sign up" }),
    );
    expect(
      await screen.findByRole("heading", { name: "Sign up" }),
    ).toBeInTheDocument();
  });

  it("TST-01-T-1 sign up form checks the password length when leaving the field", async () => {
    renderWithProviders(<AuthForm mode="register" />);
    const password = screen.getByLabelText("Password");
    expect(password).toHaveAccessibleDescription("At least 8 characters.");

    await userEvent.type(password, "short");
    expect(password).not.toHaveAttribute("aria-invalid");
    await userEvent.tab();
    expect(password).toHaveAttribute("aria-invalid", "true");
    expect(password).toHaveAccessibleDescription(
      "Use at least 8 characters (5 so far).",
    );

    await userEvent.type(password, "abc");
    expect(password).not.toHaveAttribute("aria-invalid");
  });

  it("TST-01-T-1 login form doesn't apply the new password rule", async () => {
    renderWithProviders(<AuthForm mode="login" />);
    const password = screen.getByLabelText("Password");
    await userEvent.type(password, "short");
    await userEvent.tab();
    expect(password).not.toHaveAttribute("aria-invalid");
    expect(password).not.toHaveAccessibleDescription();
  });

  it("TST-01-T-1 auth form shows and hides the password", async () => {
    renderWithProviders(<AuthForm mode="login" />);
    const password = screen.getByLabelText("Password");
    expect(password).toHaveAttribute("type", "password");
    await userEvent.click(
      screen.getByRole("button", { name: "Show password" }),
    );
    expect(password).toHaveAttribute("type", "text");
    await userEvent.click(
      screen.getByRole("button", { name: "Hide password" }),
    );
    expect(password).toHaveAttribute("type", "password");
  });

  it("TST-01-T-1 auth form explains a save waiting on login", () => {
    renderWithProviders(<AuthForm mode="login" />, {
      route: {
        pathname: "/login",
        state: {
          from: {
            pathname: "/books/works/OL1W",
            state: { pendingSave: "/works/OL1W" },
          },
        },
      },
    });
    expect(
      screen.getByText(
        "We'll save the book to your library as soon as you're in.",
      ),
    ).toBeInTheDocument();
  });

  it("clears stale errors when switching between login and signup", async () => {
    const { auth } = renderWithProviders(
      <Routes>
        <Route path="/login" element={<AuthForm mode="login" />} />
        <Route path="/signup" element={<AuthForm mode="register" />} />
      </Routes>,
      { route: "/login" },
    );
    vi.mocked(auth.login).mockRejectedValueOnce(
      new Error("Incorrect email or password"),
    );
    await fillAndSubmit("Log in");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Incorrect email or password",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Need an account? Sign up" }),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows a session-expired alert on login and hides it on signup or submit error", async () => {
    const { auth } = renderWithProviders(
      <Routes>
        <Route path="/login" element={<AuthForm mode="login" />} />
        <Route path="/signup" element={<AuthForm mode="register" />} />
      </Routes>,
      { route: { pathname: "/login", state: { sessionExpired: true } } },
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your session has expired. Please log in again.",
    );

    vi.mocked(auth.login).mockRejectedValueOnce(
      new Error("Incorrect email or password"),
    );
    await fillAndSubmit("Log in");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Incorrect email or password",
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Need an account? Sign up" }),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
