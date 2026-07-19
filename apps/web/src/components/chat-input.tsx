"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { Image, Paperclip, Send, Square, X } from "lucide-react";

interface ChatInputProps {
  onSend: (content: string, attachments?: File[]) => void;
  onStop: () => void;
  isStreaming: boolean;
  disabled?: boolean;
}

interface FilePreview {
  file: File;
  previewUrl: string;
}

export function ChatInput({ onSend, onStop, isStreaming, disabled }: ChatInputProps) {
  const [value, setValue] = useState("");
  const [attachments, setAttachments] = useState<FilePreview[]>([]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 自动调整文本输入区域的高度
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 200)}px`;
  }, [value]);

  // 组件挂载后自动聚焦到输入框
  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  // 组件卸载时清理预览 URL 对象以释放内存
  useEffect(() => {
    return () => {
      attachments.forEach((a) => URL.revokeObjectURL(a.previewUrl));
    };
  }, [attachments]);

  const handleSubmit = useCallback(() => {
    const trimmed = value.trim();
    if ((!trimmed && attachments.length === 0) || disabled || isStreaming) return;
    const files = attachments.map((a) => a.file);
    onSend(trimmed || "", files.length > 0 ? files : undefined);
    setValue("");
    setAttachments([]);
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
  }, [value, attachments, onSend, disabled, isStreaming]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files) return;

    const newAttachments: FilePreview[] = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i]!;
      const isImage = file.type.startsWith("image/");
      const isVideo = file.type.startsWith("video/");
      newAttachments.push({
        file,
        previewUrl: isImage || isVideo ? URL.createObjectURL(file) : "",
      });
    }
    setAttachments((prev) => [...prev, ...newAttachments]);
    // 重置文件输入框，以便同一个文件可以再次被选中
    if (fileInputRef.current) fileInputRef.current.value = "";
    textareaRef.current?.focus();
  }

  function removeAttachment(index: number) {
    setAttachments((prev) => {
      const next = [...prev];
      const removed = next[index];
      if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
      next.splice(index, 1);
      return next;
    });
  }

  const hasContent = value.trim().length > 0 || attachments.length > 0;

  return (
    <div className="border-t border-[color:var(--line)] bg-[color:var(--panel)]">
      <div className="mx-auto max-w-3xl px-4 py-3">
        {/* 附件预览区域 */}
        {attachments.length > 0 && (
          <div className="mb-3 flex flex-wrap gap-2">
            {attachments.map((att, i) => (
              <div
                key={i}
                className="group relative flex items-center gap-2 rounded-lg border border-[color:var(--line)] bg-white px-2 py-1.5 text-sm"
              >
                {att.previewUrl ? (
                  att.file.type.startsWith("video/") ? (
                    <video src={att.previewUrl} className="h-10 w-10 rounded object-cover" />
                  ) : (
                    <img src={att.previewUrl} alt="" className="h-10 w-10 rounded object-cover" />
                  )
                ) : (
                  <Paperclip className="h-5 w-5 text-[color:var(--muted)]" />
                )}
                <span className="max-w-[160px] truncate text-xs text-[color:var(--muted)]">
                  {att.file.name}
                </span>
                <button
                  onClick={() => removeAttachment(i)}
                  className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full border border-[color:var(--line)] bg-white text-[color:var(--muted)] opacity-0 transition-opacity group-hover:opacity-100 hover:text-[color:var(--danger)]"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* 输入行 */}
        <div className="flex items-end gap-2">
          {/* 附件按钮 */}
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={disabled || isStreaming}
            className="grid h-[44px] w-[44px] shrink-0 place-items-center rounded-lg border border-[color:var(--line)] bg-white text-[color:var(--muted)] hover:border-[color:var(--accent)] hover:text-[color:var(--accent)] transition-colors disabled:opacity-40"
            title="Attach files"
          >
            <Image className="h-5 w-5" />
          </button>

          {/* 隐藏的文件输入框 */}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,video/*"
            onChange={handleFileSelect}
            className="hidden"
          />

          {/* 文本输入区域 */}
          <textarea
            ref={textareaRef}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={disabled ? "Select or create a session to start..." : "Type a message... (Enter to send, Shift+Enter for newline)"}
            disabled={disabled || isStreaming}
            rows={1}
            className="min-h-[44px] max-h-[200px] flex-1 resize-none rounded-lg border border-[color:var(--line)] bg-white px-4 py-[11px] text-sm leading-relaxed outline-none transition-colors focus:border-[color:var(--accent)] disabled:opacity-40 placeholder:text-[color:var(--muted)]"
          />

          {/* 发送 / 停止按钮 */}
          {isStreaming ? (
            <button
              onClick={onStop}
              className="grid h-[44px] w-[44px] shrink-0 place-items-center rounded-lg bg-[color:var(--danger)] text-white hover:opacity-90 transition-opacity"
              title="Stop generating"
            >
              <Square className="h-[18px] w-[18px] fill-current" />
            </button>
          ) : (
            <button
              onClick={handleSubmit}
              disabled={!hasContent || disabled}
              className="grid h-[44px] w-[44px] shrink-0 place-items-center rounded-lg bg-[color:var(--accent)] text-white hover:opacity-90 transition-opacity disabled:opacity-30"
              title="Send message"
            >
              <Send className="h-[18px] w-[18px]" />
            </button>
          )}
        </div>

        {/* 提示信息 */}
        <p className="mt-1.5 text-center text-[11px] text-[color:var(--muted)]">
          Supports images &amp; videos as attachments
        </p>
      </div>
    </div>
  );
}
