import { describe, expect, it } from "vitest";
import { redactSecrets } from "@response-harness/core";

describe("redactSecrets", () => {
  it("redacts common API keys, tokens and private keys", () => {
    const secret = [
      "openai sk-abcdefgh12345678",
      "github ghp_abcdefghijklmnopqrstuvwxyz1234",
      "aws AKIAIOSFODNN7EXAMPLE",
      "slack xoxb-123456789012-abcdefghijkl",
      "google AIzaSyA1234567890abcdefghijklmnopqrstuv",
      "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature12345",
      "header Bearer abcdefgh12345678",
      "env API_KEY=super-secret-value",
      "url postgres://user:password123@db.example.com/app"
    ].join("\n");

    const redacted = redactSecrets(secret);

    expect(redacted).not.toContain("sk-abcdefgh12345678");
    expect(redacted).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz1234");
    expect(redacted).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(redacted).not.toContain("xoxb-123456789012-abcdefghijkl");
    expect(redacted).not.toContain("AIzaSyA1234567890abcdefghijklmnopqrstuv");
    expect(redacted).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(redacted).not.toContain("abcdefgh12345678");
    expect(redacted).not.toContain("super-secret-value");
    expect(redacted).not.toContain("password123");
    expect(redacted).toContain("[redacted");
  });

  it("redacts a full private key block", () => {
    const block = [
      "-----BEGIN RSA PRIVATE KEY-----",
      "MIIEowIBAAKCAQEA1234567890",
      "-----END RSA PRIVATE KEY-----"
    ].join("\n");

    const redacted = redactSecrets(`before\n${block}\nafter`);

    expect(redacted).toBe("before\n[redacted private key]\nafter");
  });

  it("keeps ordinary logs readable", () => {
    const text = "the token count is 42; password policy documented in docs/SECURITY.md";

    expect(redactSecrets(text)).toBe(text);
  });
});
