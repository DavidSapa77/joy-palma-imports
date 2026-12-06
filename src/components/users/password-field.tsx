"use client";

import { WandSparkles } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { generatePassword } from "@/lib/generate-password";
import { NEW_PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH } from "@/lib/validators/auth";

/**
 * The password the Owner sets for someone (Add user, Reset password). Shown
 * in plain text on purpose: the Owner reads it out or copies it to hand it
 * over. "Generate" fills in a strong one (lib/generate-password.ts).
 */
export function PasswordField({
  id,
  label = "Password",
  value,
  onChange,
  error,
}: {
  id: string;
  label?: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete="new-password"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={PASSWORD_MAX_LENGTH}
          className="min-w-0 flex-1 font-mono"
          required
          aria-invalid={!!error}
          aria-describedby={error ? `${errorId} ${hintId}` : hintId}
        />
        <Button type="button" variant="outline" onClick={() => onChange(generatePassword())}>
          <WandSparkles aria-hidden="true" />
          Generate
        </Button>
      </div>
      <p id={hintId} className="text-xs text-muted-foreground">
        At least {NEW_PASSWORD_MIN_LENGTH} characters. Type one or press Generate, then give it to
        them.
      </p>
      {error && (
        <p id={errorId} className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
