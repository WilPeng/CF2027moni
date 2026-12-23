function needsFreeTeamApproval(round, member) {
  return round?.groupingMode === 'free' && member?.awaitingCaptainApproval === true
}

const freeTeamApprovalRequired = {
  success: false,
  error: '请等待队长确认入队，确认后即可投掷公演骰子',
  code: 'TEAM_APPROVAL_REQUIRED'
}

module.exports = { needsFreeTeamApproval, freeTeamApprovalRequired }
