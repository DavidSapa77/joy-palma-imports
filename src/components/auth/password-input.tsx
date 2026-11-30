"use client";

import { Eye, EyeOff } from "lucide-react";
import { useState, type ComponentProps, type ReactNode } from "react";

import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { cn } from "@/lib/utils";

/** Password field with a show/hide toggle and an optional icon on the left (aria-hidden). */
export function PasswordInput({
  className,
  leadingIcon,
  ...props
}: Omit<ComponentProps<"input">, "type"> & { leadingIcon?: ReactNode }) {
  const [visible, setVisible] = useState(false);
  return (
    <InputGroup className={cn("sm:h-10", className)}>
      {leadingIcon && (
        <InputGroupAddon align="inline-start" aria-hidden="true">
          {leadingIcon}
        </InputGroupAddon>
      )}
      <InputGroupInput type={visible ? "text" : "password"} {...props} />
      <InputGroupAddon align="inline-end">
        <InputGroupButton
          size="icon-sm"
          className="size-11 sm:size-8"
          aria-label={visible ? "Hide password" : "Show password"}
          aria-pressed={visible}
          aria-controls={props.id}
          onClick={() => setVisible((v) => !v)}
        >
          {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
        </InputGroupButton>
      </InputGroupAddon>
    </InputGroup>
  );
}
