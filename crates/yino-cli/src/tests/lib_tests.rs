use clap::Parser;

use super::{YinoCli, run_parsed_cli};

#[test]
fn config_path_defaults_to_user_config_and_preserves_explicit_override() {
    let user_config = yino_config::ConfigLoader::default_user_config_path().unwrap();
    assert_eq!(
        crate::management_commands::resolved_config_path(None).unwrap(),
        user_config
    );

    let explicit = std::path::Path::new("isolated/config.toml");
    assert_eq!(
        crate::management_commands::resolved_config_path(Some(explicit)).unwrap(),
        explicit
    );
}

#[test]
fn exec_command_accepts_hyphenated_program_args() {
    let cli = YinoCli::parse_from_args([
        "yino",
        "exec",
        "--timeout-ms",
        "10000",
        "cargo",
        "--version",
    ]);

    let Some(super::YinoCommand::Exec(command)) = cli.command else {
        panic!("exec 子命令应被解析");
    };
    assert_eq!(command.timeout_ms, Some(10_000));
    assert_eq!(command.kind, super::ExecKind::Command);
    assert_eq!(command.command, vec!["cargo", "--version"]);
}

#[test]
fn coding_commands_are_top_level_and_planned() {
    let run = YinoCli::parse_from_args(["yino", "run", "检查仓库"]);
    assert!(matches!(run.command, Some(super::YinoCommand::Run(_))));
    assert_eq!(
        super::plan_invocation(&run),
        super::CliInvocation::Command { name: "run" }
    );

    let stop = YinoCli::parse_from_args(["yino", "stop", "--session", "session-1"]);
    assert!(matches!(stop.command, Some(super::YinoCommand::Stop(_))));

    let session = YinoCli::parse_from_args(["yino", "debug", "session", "list"]);
    assert!(matches!(
        session.command,
        Some(super::YinoCommand::Debug(super::DebugCommand {
            command: Some(super::DebugSubcommand::Session(_)),
        }))
    ));

    let removed = YinoCli::try_parse_from(["yino", "session", "list"]);
    assert!(removed.is_err());

    let chat = YinoCli::parse_from_args(["yino", "chat"]);
    assert!(chat.command.is_none());
    assert_eq!(chat.prompt.as_deref(), Some("chat"));

    let work = YinoCli::parse_from_args(["yino", "work"]);
    assert!(work.command.is_none());
    assert_eq!(work.prompt.as_deref(), Some("work"));
}

#[test]
fn no_subcommand_without_prompt_starts_agent_tui_entry() {
    let cli = YinoCli::parse_from_args(["yino", "--format", "json"]);
    let result = run_parsed_cli(&cli);
    let report: serde_json::Value = serde_json::from_str(&result.stdout).unwrap();

    assert_eq!(result.exit_code, 0);
    assert_eq!(report["status"], "agent_tui_started");
    assert_eq!(report["kind"], "agent");
    assert_eq!(report["focusTarget"], "agent_composer");
    assert!(report["submittedPrompt"].is_null());
}

#[test]
fn no_subcommand_with_prompt_prefills_agent_tui_entry() {
    let cli = YinoCli::parse_from_args(["yino", "--format", "json", "总结仓库"]);
    let result = run_parsed_cli(&cli);
    let report: serde_json::Value = serde_json::from_str(&result.stdout).unwrap();

    assert_eq!(result.exit_code, 0);
    assert_eq!(report["status"], "agent_tui_started");
    assert_eq!(report["prompt"], "总结仓库");
    assert_eq!(report["focusTarget"], "agent_composer");
}
