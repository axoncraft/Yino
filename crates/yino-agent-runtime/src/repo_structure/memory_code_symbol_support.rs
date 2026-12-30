//! Code symbol memory support helpers.

use std::{fs, path::Path};

use yino_domain::{YinoError, YinoResult};

pub(super) fn validate_project_root(project_root: &Path) -> YinoResult<()> {
    let metadata = fs::metadata(project_root)
        .map_err(|_| YinoError::runtime_failure("代码符号项目根目录不可读"))?;
    if !metadata.is_dir() {
        return Err(YinoError::runtime_failure("代码符号项目根目录无效"));
    }
    Ok(())
}
